package com.skillpath.backend.service;

import com.skillpath.backend.dto.CourseSuggestionItem;
import com.skillpath.backend.dto.CourseSuggestionRoleItem;
import com.skillpath.backend.dto.CourseSuggestionsResponse;
import com.skillpath.backend.exception.ResourceNotFoundException;
import java.sql.Date;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class CourseSuggestionService {

    public static final int MAX_CACHE_ENTRIES = 50;

    private final JdbcTemplate jdbcTemplate;
    private final CourseService courseService;
    private final ReadinessService readinessService;
    private final SeedStatus seedStatus;

    private final int windowMonths;
    private final double openingsScalingFactor;
    private final int minOpenings;
    private final double minCoverage;
    private final int maxItems;
    private final double targetRatio;
    private final int seatsPerTrainer;

    private final ConcurrentHashMap<Long, CourseSuggestionsResponse> responseCache = new ConcurrentHashMap<>();

    @Autowired
    public CourseSuggestionService(
        JdbcTemplate jdbcTemplate,
        CourseService courseService,
        @Autowired(required = false) ReadinessService readinessService,
        @Autowired(required = false) SeedStatus seedStatus,
        @Value("${skillpath.flags.window-months:12}") int windowMonths,
        @Value("${skillpath.flags.openings-scaling-factor:1.0}") double openingsScalingFactor,
        @Value("${skillpath.flags.min-openings:20}") int minOpenings,
        @Value("${skillpath.suggestions.min-coverage:40.0}") double minCoverage,
        @Value("${skillpath.suggestions.max-items:5}") int maxItems,
        @Value("${skillpath.plan.target-ratio:1.0}") double targetRatio,
        @Value("${skillpath.plan.seats-per-trainer:25}") int seatsPerTrainer
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.courseService = courseService;
        this.readinessService = readinessService;
        this.seedStatus = seedStatus;
        this.windowMonths = windowMonths;
        this.openingsScalingFactor = openingsScalingFactor;
        this.minOpenings = minOpenings;
        this.minCoverage = minCoverage;
        this.maxItems = maxItems;
        this.targetRatio = targetRatio;
        this.seatsPerTrainer = seatsPerTrainer;

        if (this.seedStatus != null) {
            this.seedStatus.addCacheClearListener(this::clearCache);
        } else if (this.readinessService != null && this.readinessService.getSeedStatus() != null) {
            this.readinessService.getSeedStatus().addCacheClearListener(this::clearCache);
        }
    }

    public void clearCache() {
        responseCache.clear();
    }

    public int getCacheSize() {
        return responseCache.size();
    }

    private void putCache(Long districtId, CourseSuggestionsResponse response) {
        synchronized (responseCache) {
            while (responseCache.size() >= MAX_CACHE_ENTRIES && !responseCache.containsKey(districtId)) {
                Iterator<Long> it = responseCache.keySet().iterator();
                if (it.hasNext()) {
                    responseCache.remove(it.next());
                } else {
                    break;
                }
            }
            responseCache.put(districtId, response);
        }
    }

    private boolean isReady() {
        if (seedStatus != null && !SeedStatus.PHASE_READY.equals(seedStatus.getPhase())) {
            return false;
        }
        if (readinessService == null) {
            return false;
        }
        try {
            return readinessService.getReadiness().ready();
        } catch (Exception e) {
            return false;
        }
    }

    public CourseSuggestionsResponse getCourseSuggestions(Long districtId) {
        if (districtId == null) {
            throw new ResourceNotFoundException("District ID cannot be null");
        }

        String districtName;
        try {
            districtName = jdbcTemplate.queryForObject(
                "SELECT name FROM district WHERE id = ?",
                String.class,
                districtId
            );
        } catch (EmptyResultDataAccessException e) {
            throw new ResourceNotFoundException("District not found: " + districtId);
        }
        if (districtName == null) {
            throw new ResourceNotFoundException("District not found: " + districtId);
        }

        boolean ready = isReady();
        if (ready) {
            CourseSuggestionsResponse cached = responseCache.get(districtId);
            if (cached != null) {
                return cached;
            }
        }

        // Determine latest offering year for the district, falling back to global max year if district has no offerings.
        Integer latestOfferingYear = jdbcTemplate.queryForObject(
            "SELECT MAX(\"year\") FROM course_offering WHERE district_id = ?",
            Integer.class,
            districtId
        );
        if (latestOfferingYear == null) {
            latestOfferingYear = jdbcTemplate.queryForObject(
                "SELECT MAX(\"year\") FROM course_offering",
                Integer.class
            );
        }

        // 1. Candidate courses: courses with NO course_offering row in this district for the latest offering year.
        List<CandidateCourse> candidates = loadCandidateCourses(districtId, latestOfferingYear);

        // 2. Openings per role in this district over the configured window.
        Map<Long, Long> postingsByRole = loadPostingsByRoleInWindow(districtId);

        // 3. Supply per role in this district for the latest offering year.
        // Simplification: a course feeding several roles shares its seats across them,
        // and supply is counted per role (all seats of offered courses linked to that role).
        Map<Long, Integer> supplyByRole = loadSupplyByRole(districtId, latestOfferingYear);

        // 4. Linked roles per course (with role names).
        Map<Long, List<RoleRef>> rolesByCourse = loadRolesByCourse();

        int insufficientDataCount = 0;
        List<CourseSuggestionItem> eligible = new ArrayList<>();
        int effectiveSeatsPerTrainer = Math.max(1, this.seatsPerTrainer);
        int effectiveMaxItems = Math.max(0, this.maxItems);

        Set<CourseService.CourseRoleDistrictKey> coverageTargets = new HashSet<>();
        for (CandidateCourse candidate : candidates) {
            for (RoleRef role : rolesByCourse.getOrDefault(candidate.id(), List.of())) {
                coverageTargets.add(new CourseService.CourseRoleDistrictKey(candidate.id(), role.id(), districtId));
            }
        }
        Map<CourseService.CourseRoleDistrictKey, Double> coverageScores =
            courseService.getCourseCoverageScores(coverageTargets, districtId);

        for (CandidateCourse candidate : candidates) {
            List<RoleRef> linkedRoles = rolesByCourse.getOrDefault(candidate.id(), List.of());

            double totalOpenings = 0.0;
            int totalSupply = 0;
            double unmetOpenings = 0.0;
            List<CourseSuggestionRoleItem> roleItems = new ArrayList<>(linkedRoles.size());

            for (RoleRef role : linkedRoles) {
                long postings = postingsByRole.getOrDefault(role.id(), 0L);
                double roleOpenings = postings * this.openingsScalingFactor;
                int roleSupply = supplyByRole.getOrDefault(role.id(), 0);
                double roleUnmet = Math.max(0.0, roleOpenings - roleSupply);

                totalOpenings += roleOpenings;
                totalSupply += roleSupply;
                unmetOpenings += roleUnmet;

                roleItems.add(new CourseSuggestionRoleItem(
                    role.id(),
                    role.name(),
                    roleOpenings,
                    roleSupply,
                    roleUnmet
                ));
            }

            if (totalOpenings < this.minOpenings) {
                insufficientDataCount++;
                continue;
            }

            if (unmetOpenings < this.minOpenings) {
                continue;
            }

            double coverage = computeCourseCoverage(candidate.id(), districtId, linkedRoles, coverageScores);
            if (coverage < this.minCoverage) {
                continue;
            }

            double score = unmetOpenings * coverage / 100.0;
            int suggestedSeats = (int) Math.max(0, Math.ceil(unmetOpenings * this.targetRatio));
            int trainersNeeded = (int) Math.max(0, Math.ceil((double) suggestedSeats / effectiveSeatsPerTrainer));

            eligible.add(new CourseSuggestionItem(
                candidate.id(),
                candidate.name(),
                coverage,
                totalOpenings,
                totalSupply,
                unmetOpenings,
                score,
                suggestedSeats,
                trainersNeeded,
                roleItems
            ));
        }

        eligible.sort(
            Comparator.comparingDouble(CourseSuggestionItem::score).reversed()
                .thenComparing(CourseSuggestionItem::courseId)
        );

        List<CourseSuggestionItem> topItems = eligible.size() > effectiveMaxItems
            ? eligible.subList(0, effectiveMaxItems)
            : eligible;

        CourseSuggestionsResponse response = new CourseSuggestionsResponse(
            districtId,
            districtName,
            this.windowMonths,
            latestOfferingYear,
            candidates.size(),
            insufficientDataCount,
            topItems,
            true
        );

        if (ready) {
            putCache(districtId, response);
        }

        return response;
    }

    private List<CandidateCourse> loadCandidateCourses(Long districtId, Integer latestOfferingYear) {
        if (latestOfferingYear == null) {
            return jdbcTemplate.query(
                "SELECT id, name FROM course ORDER BY id ASC",
                (rs, rowNum) -> new CandidateCourse(rs.getLong("id"), rs.getString("name"))
            );
        }
        String sql = """
            SELECT c.id, c.name
            FROM course c
            WHERE NOT EXISTS (
                SELECT 1 FROM course_offering co
                WHERE co.course_id = c.id AND co.district_id = ? AND co."year" = ?
            )
            ORDER BY c.id ASC
            """;
        return jdbcTemplate.query(
            sql,
            (rs, rowNum) -> new CandidateCourse(rs.getLong("id"), rs.getString("name")),
            districtId,
            latestOfferingYear
        );
    }

    private Map<Long, Long> loadPostingsByRoleInWindow(Long districtId) {
        Map<Long, Long> postingsByRole = new HashMap<>();
        Date maxDateSql = jdbcTemplate.queryForObject(
            "SELECT MAX(posted_on) FROM job_posting",
            Date.class
        );
        if (maxDateSql == null) {
            return postingsByRole;
        }
        LocalDate windowEnd = maxDateSql.toLocalDate();
        LocalDate windowStart = windowEnd.minusMonths(this.windowMonths).plusDays(1);

        String sql = """
            SELECT jp.role_id, COUNT(*) AS posting_count
            FROM job_posting jp
            WHERE jp.district_id = ? AND jp.posted_on >= ? AND jp.posted_on <= ?
            GROUP BY jp.role_id
            """;
        jdbcTemplate.query(
            sql,
            rs -> {
                postingsByRole.put(rs.getLong("role_id"), rs.getLong("posting_count"));
            },
            districtId,
            Date.valueOf(windowStart),
            Date.valueOf(windowEnd)
        );
        return postingsByRole;
    }

    private Map<Long, Integer> loadSupplyByRole(Long districtId, Integer latestOfferingYear) {
        Map<Long, Integer> supplyByRole = new HashMap<>();
        if (latestOfferingYear == null) {
            return supplyByRole;
        }
        String sql = """
            SELECT cr.role_id, COALESCE(SUM(co.seats), 0) AS total_seats
            FROM course_offering co
            JOIN course_role cr ON cr.course_id = co.course_id
            WHERE co.district_id = ? AND co."year" = ?
            GROUP BY cr.role_id
            """;
        jdbcTemplate.query(
            sql,
            rs -> {
                supplyByRole.put(rs.getLong("role_id"), rs.getInt("total_seats"));
            },
            districtId,
            latestOfferingYear
        );
        return supplyByRole;
    }

    private Map<Long, List<RoleRef>> loadRolesByCourse() {
        Map<Long, List<RoleRef>> rolesByCourse = new HashMap<>();
        String sql = """
            SELECT cr.course_id, r.id AS role_id, r.name AS role_name
            FROM course_role cr
            JOIN role r ON r.id = cr.role_id
            ORDER BY cr.course_id ASC, r.id ASC
            """;
        jdbcTemplate.query(sql, rs -> {
            long courseId = rs.getLong("course_id");
            RoleRef role = new RoleRef(rs.getLong("role_id"), rs.getString("role_name"));
            rolesByCourse.computeIfAbsent(courseId, k -> new ArrayList<>()).add(role);
        });
        return rolesByCourse;
    }

    private double computeCourseCoverage(
        Long courseId,
        Long districtId,
        List<RoleRef> linkedRoles,
        Map<CourseService.CourseRoleDistrictKey, Double> coverageScores
    ) {
        if (linkedRoles.isEmpty()) {
            return 0.0;
        }
        double sum = 0.0;
        int count = 0;
        for (RoleRef role : linkedRoles) {
            Double score = coverageScores.get(
                new CourseService.CourseRoleDistrictKey(courseId, role.id(), districtId)
            );
            if (score != null) {
                sum += score;
                count++;
            }
        }
        return count > 0 ? sum / count : 0.0;
    }

    private record CandidateCourse(long id, String name) {}
    private record RoleRef(long id, String name) {}
}
