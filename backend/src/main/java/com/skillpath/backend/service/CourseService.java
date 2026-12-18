package com.skillpath.backend.service;

import com.skillpath.backend.dto.CourseAlignmentResponse;
import com.skillpath.backend.dto.CourseItem;
import com.skillpath.backend.dto.SkillShareItem;
import com.skillpath.backend.exception.BadRequestException;
import com.skillpath.backend.exception.ResourceNotFoundException;
import java.sql.Date;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class CourseService {

    private final JdbcTemplate jdbcTemplate;
    private final int defaultWindowMonths;
    private final int defaultTopNSkills;

    public CourseService(
        JdbcTemplate jdbcTemplate,
        @Value("${skillpath.alignment.window-months:3}") int defaultWindowMonths,
        @Value("${skillpath.alignment.top-n-skills:15}") int defaultTopNSkills
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.defaultWindowMonths = defaultWindowMonths;
        this.defaultTopNSkills = defaultTopNSkills;
    }

    public List<CourseItem> getCourses() {
        String sql = "SELECT c.id, c.name, c.sector, c.duration_weeks, " +
            "COUNT(DISTINCT cs.skill_id) AS skill_count, " +
            "COUNT(DISTINCT cr.role_id) AS linked_role_count " +
            "FROM course c " +
            "LEFT JOIN course_skill cs ON c.id = cs.course_id " +
            "LEFT JOIN course_role cr ON c.id = cr.course_id " +
            "GROUP BY c.id, c.name, c.sector, c.duration_weeks " +
            "ORDER BY c.name ASC";

        return jdbcTemplate.query(sql, (rs, rowNum) -> new CourseItem(
            rs.getLong("id"),
            rs.getString("name"),
            rs.getString("sector"),
            rs.getInt("duration_weeks"),
            rs.getLong("skill_count"),
            rs.getLong("linked_role_count")
        ));
    }

    private static final Comparator<SkillShareItem> SHARE_COMPARATOR = Comparator
        .comparingDouble(SkillShareItem::demandShare)
        .reversed()
        .thenComparing(SkillShareItem::name);

    public record CourseRoleDistrictKey(long courseId, long roleId, long districtId) {}

    private record AlignmentScopeParams(
        Long roleId,
        String roleName,
        Long districtId,
        int effectiveWindow,
        int effectiveTopN
    ) {}

    private record RoleDistrictKey(long roleId, long districtId) {}

    private record LevelBest(String level, long count) {}

    private record RoleDemandScope(
        long postingsInScope,
        List<SkillShareItem> topSkills,
        double sumTopDemandShare,
        Map<Long, String> typicalRequiredLevels
    ) {}

    private record CourseSummary(long id, String name) {}

    public static int levelRank(String level) {
        if (level == null) {
            return 0;
        }
        return switch (level.trim().toLowerCase(Locale.ROOT)) {
            case "basic" -> 1;
            case "intermediate" -> 2;
            case "advanced" -> 3;
            default -> 0;
        };
    }

    public static boolean isLevelMet(String taughtLevel, String requiredLevel) {
        int requiredRank = levelRank(requiredLevel);
        int taughtRank = levelRank(taughtLevel);
        if (requiredRank == 0 || taughtRank == 0) {
            return true;
        }
        return taughtRank >= requiredRank;
    }

    private static LevelBest pickBetterLevel(LevelBest current, String candidateLevel, long candidateCount) {
        if (candidateLevel == null || candidateLevel.isBlank()) {
            return current;
        }
        String trimmed = candidateLevel.trim();
        if (current == null || candidateCount > current.count()) {
            return new LevelBest(trimmed, candidateCount);
        }
        if (candidateCount < current.count()) {
            return current;
        }
        int candRank = levelRank(trimmed);
        int curRank = levelRank(current.level());
        if (candRank > 0 && curRank > 0) {
            if (candRank < curRank) {
                return new LevelBest(trimmed, candidateCount);
            }
            return current;
        }
        if (candRank > 0 && curRank == 0) {
            return new LevelBest(trimmed, candidateCount);
        }
        if (candRank == 0 && curRank > 0) {
            return current;
        }
        return trimmed.compareToIgnoreCase(current.level()) < 0
            ? new LevelBest(trimmed, candidateCount)
            : current;
    }

    /**
     * Computes course alignment against a target role in a given district scope (or national if null).
     *
     * A skill counts as covered only if taught_level is at or above the typical required_level
     * (most common posting_skill.required_level in scope and window; tie breaks to lower level).
     * Missing levels count as met. Taught-but-too-low skills stay in missingSkills with levelTooLow=true.
     * Edge case: If postingsInScope is 0, returns coverageScore 0.0 and empty covered/missing skill lists.
     */
    public CourseAlignmentResponse getCourseAlignment(
        Long courseId,
        Long roleId,
        Long districtId,
        Integer overrideTopN,
        Integer overrideWindowMonths
    ) {
        if (roleId == null) {
            throw new BadRequestException("role parameter is required");
        }

        // 1. Validate course
        String courseName;
        try {
            courseName = jdbcTemplate.queryForObject(
                "SELECT name FROM course WHERE id = ?",
                String.class,
                courseId
            );
        } catch (EmptyResultDataAccessException e) {
            throw new ResourceNotFoundException("Course not found: " + courseId);
        }

        AlignmentScopeParams scope = validateRoleAndScope(roleId, districtId, overrideTopN, overrideWindowMonths);

        // 4. Role linked to course
        Integer roleLinkCount = jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM course_role WHERE course_id = ? AND role_id = ?",
            Integer.class,
            courseId,
            roleId
        );
        boolean roleLinkedToCourse = (roleLinkCount != null && roleLinkCount > 0);

        // 5. Skills taught by course with taught_level
        Map<Long, String> courseSkillLevels = new HashMap<>();
        jdbcTemplate.query(
            "SELECT skill_id, taught_level FROM course_skill WHERE course_id = ?",
            rs -> {
                courseSkillLevels.put(rs.getLong("skill_id"), rs.getString("taught_level"));
            },
            courseId
        );

        RoleDemandScope demandScope = loadRoleDemandScope(scope);
        return buildCourseAlignmentResponse(courseId, courseName, scope, roleLinkedToCourse, demandScope, courseSkillLevels);
    }

    /**
     * Computes course alignment for every course in the catalog (sorted by course id)
     * against a target role in a given district scope (or national if null).
     */
    public List<CourseAlignmentResponse> getAllCourseAlignments(
        Long roleId,
        Long districtId,
        Integer overrideTopN,
        Integer overrideWindowMonths
    ) {
        AlignmentScopeParams scope = validateRoleAndScope(roleId, districtId, overrideTopN, overrideWindowMonths);

        List<CourseSummary> courses = jdbcTemplate.query(
            "SELECT id, name FROM course ORDER BY id ASC",
            (rs, rowNum) -> new CourseSummary(rs.getLong("id"), rs.getString("name"))
        );

        Set<Long> linkedCourseIds = new HashSet<>(
            jdbcTemplate.queryForList(
                "SELECT course_id FROM course_role WHERE role_id = ?",
                Long.class,
                scope.roleId()
            )
        );

        Map<Long, Map<Long, String>> courseSkillsMap = loadAllCourseSkills();
        RoleDemandScope demandScope = loadRoleDemandScope(scope);

        return courses.stream()
            .map(c -> buildCourseAlignmentResponse(
                c.id(),
                c.name(),
                scope,
                linkedCourseIds.contains(c.id()),
                demandScope,
                courseSkillsMap.getOrDefault(c.id(), Map.of())
            ))
            .toList();
    }

    /**
     * Batch-computes coverage scores for a set of (courseId, roleId, districtId) triples
     * using one aggregated scan per table and the exact same alignment scoring logic.
     */
    public Map<CourseRoleDistrictKey, Double> getCourseCoverageScores(
        Collection<CourseRoleDistrictKey> targets,
        Long filterDistrictId
    ) {
        if (targets == null || targets.isEmpty()) {
            return Map.of();
        }

        String latestMonth = jdbcTemplate.queryForObject(
            "SELECT MAX(\"month\") FROM demand_monthly",
            String.class
        );
        if (latestMonth == null) {
            Map<CourseRoleDistrictKey, Double> emptyScores = new HashMap<>();
            for (CourseRoleDistrictKey key : targets) {
                emptyScores.put(key, 0.0);
            }
            return emptyScores;
        }

        YearMonth latest = YearMonth.parse(latestMonth);
        YearMonth start = latest.minusMonths(defaultWindowMonths - 1);
        String fromMonth = start.toString();
        String toMonth = latest.toString();
        Date fromDate = Date.valueOf(start.atDay(1));
        Date toDate = Date.valueOf(latest.atEndOfMonth());

        Set<RoleDistrictKey> neededRoleDistricts = new HashSet<>();
        for (CourseRoleDistrictKey target : targets) {
            neededRoleDistricts.add(new RoleDistrictKey(target.roleId(), target.districtId()));
        }

        // 1. Total postings per (role_id, district_id)
        Map<RoleDistrictKey, Long> postingsMap = new HashMap<>();
        List<Object> totalParams = new ArrayList<>();
        totalParams.add(fromMonth);
        totalParams.add(toMonth);
        String totalSql = "SELECT role_id, district_id, SUM(grp_total) AS postings_in_scope FROM (" +
            "SELECT role_id, district_id, \"month\", MAX(postings_total) AS grp_total FROM demand_monthly " +
            "WHERE \"month\" >= ? AND \"month\" <= ? ";
        if (filterDistrictId != null) {
            totalSql += "AND district_id = ? ";
            totalParams.add(filterDistrictId);
        }
        totalSql += "GROUP BY district_id, role_id, \"month\") t GROUP BY role_id, district_id";

        jdbcTemplate.query(totalSql, rs -> {
            RoleDistrictKey rdKey = new RoleDistrictKey(rs.getLong("role_id"), rs.getLong("district_id"));
            if (neededRoleDistricts.contains(rdKey)) {
                long postings = rs.getLong("postings_in_scope");
                if (postings > 0L) {
                    postingsMap.put(rdKey, postings);
                }
            }
        }, totalParams.toArray());

        // 2. Skill demand per (role_id, district_id)
        Map<RoleDistrictKey, List<SkillShareItem>> skillsByRoleDistrict = new HashMap<>();
        if (!postingsMap.isEmpty()) {
            List<Object> skillParams = new ArrayList<>();
            skillParams.add(fromMonth);
            skillParams.add(toMonth);
            String skillSql = "SELECT dm.role_id, dm.district_id, dm.skill_id, s.name, SUM(dm.postings_with_skill) AS postings_with_skill " +
                "FROM demand_monthly dm " +
                "JOIN skill s ON s.id = dm.skill_id " +
                "WHERE dm.\"month\" >= ? AND dm.\"month\" <= ? ";
            if (filterDistrictId != null) {
                skillSql += "AND dm.district_id = ? ";
                skillParams.add(filterDistrictId);
            }
            skillSql += "GROUP BY dm.role_id, dm.district_id, dm.skill_id, s.name";

            jdbcTemplate.query(skillSql, rs -> {
                RoleDistrictKey rdKey = new RoleDistrictKey(rs.getLong("role_id"), rs.getLong("district_id"));
                Long postingsInScope = postingsMap.get(rdKey);
                if (postingsInScope != null && postingsInScope > 0L) {
                    long skillId = rs.getLong("skill_id");
                    String skillName = rs.getString("name");
                    long withSkill = rs.getLong("postings_with_skill");
                    double demandShare = (double) withSkill / postingsInScope;
                    skillsByRoleDistrict
                        .computeIfAbsent(rdKey, k -> new ArrayList<>())
                        .add(new SkillShareItem(skillId, skillName, demandShare));
                }
            }, skillParams.toArray());
        }

        // Build top-N skills per (role_id, district_id) and track needed skill IDs
        Map<RoleDistrictKey, List<SkillShareItem>> topSkillsByRoleDistrict = new HashMap<>();
        Map<RoleDistrictKey, Double> sumTopByRoleDistrict = new HashMap<>();
        Map<RoleDistrictKey, Set<Long>> topSkillIdsByRoleDistrict = new HashMap<>();
        for (Map.Entry<RoleDistrictKey, List<SkillShareItem>> entry : skillsByRoleDistrict.entrySet()) {
            List<SkillShareItem> sorted = new ArrayList<>(entry.getValue());
            sorted.sort(SHARE_COMPARATOR);
            List<SkillShareItem> topSkills = sorted.stream().limit(defaultTopNSkills).toList();
            double sumTop = topSkills.stream().mapToDouble(SkillShareItem::demandShare).sum();
            Set<Long> topIds = new HashSet<>(topSkills.size());
            for (SkillShareItem item : topSkills) {
                topIds.add(item.skillId());
            }
            topSkillsByRoleDistrict.put(entry.getKey(), topSkills);
            sumTopByRoleDistrict.put(entry.getKey(), sumTop);
            topSkillIdsByRoleDistrict.put(entry.getKey(), topIds);
        }

        // 3. One grouped scan of posting_skill for all needed (role_id, district_id, top skill_id)
        Map<RoleDistrictKey, Map<Long, LevelBest>> bestLevelByRoleDistrict = new HashMap<>();
        if (!topSkillIdsByRoleDistrict.isEmpty()) {
            List<Object> levelParams = new ArrayList<>();
            levelParams.add(fromDate);
            levelParams.add(toDate);
            String levelSql = "SELECT jp.role_id, jp.district_id, ps.skill_id, ps.required_level, COUNT(*) AS cnt " +
                "FROM posting_skill ps " +
                "JOIN job_posting jp ON jp.id = ps.posting_id " +
                "WHERE jp.posted_on >= ? AND jp.posted_on <= ? ";
            if (filterDistrictId != null) {
                levelSql += "AND jp.district_id = ? ";
                levelParams.add(filterDistrictId);
            }
            levelSql += "AND ps.required_level IS NOT NULL " +
                "GROUP BY jp.role_id, jp.district_id, ps.skill_id, ps.required_level";

            jdbcTemplate.query(levelSql, rs -> {
                RoleDistrictKey rdKey = new RoleDistrictKey(rs.getLong("role_id"), rs.getLong("district_id"));
                Set<Long> topIds = topSkillIdsByRoleDistrict.get(rdKey);
                if (topIds == null) {
                    return;
                }
                long skillId = rs.getLong("skill_id");
                if (!topIds.contains(skillId)) {
                    return;
                }
                String reqLevel = rs.getString("required_level");
                long cnt = rs.getLong("cnt");
                Map<Long, LevelBest> perSkill = bestLevelByRoleDistrict.computeIfAbsent(rdKey, k -> new HashMap<>());
                perSkill.put(skillId, pickBetterLevel(perSkill.get(skillId), reqLevel, cnt));
            }, levelParams.toArray());
        }

        // Build RoleDemandScope per (role_id, district_id)
        Map<RoleDistrictKey, RoleDemandScope> scopesByRoleDistrict = new HashMap<>();
        for (RoleDistrictKey rdKey : neededRoleDistricts) {
            long postings = postingsMap.getOrDefault(rdKey, 0L);
            if (postings <= 0L) {
                scopesByRoleDistrict.put(rdKey, new RoleDemandScope(0L, List.of(), 0.0, Map.of()));
                continue;
            }
            List<SkillShareItem> topSkills = topSkillsByRoleDistrict.getOrDefault(rdKey, List.of());
            double sumTop = sumTopByRoleDistrict.getOrDefault(rdKey, 0.0);
            Map<Long, LevelBest> bestMap = bestLevelByRoleDistrict.getOrDefault(rdKey, Map.of());
            Map<Long, String> typicalLevels = new HashMap<>();
            for (Map.Entry<Long, LevelBest> e : bestMap.entrySet()) {
                if (e.getValue() != null) {
                    typicalLevels.put(e.getKey(), e.getValue().level());
                }
            }
            scopesByRoleDistrict.put(rdKey, new RoleDemandScope(postings, topSkills, sumTop, typicalLevels));
        }

        // 4. Load all course skills and compute via the single shared alignment builder
        Map<Long, Map<Long, String>> courseSkillsMap = loadAllCourseSkills();
        Map<CourseRoleDistrictKey, Double> results = new HashMap<>(targets.size());
        for (CourseRoleDistrictKey target : targets) {
            RoleDistrictKey rdKey = new RoleDistrictKey(target.roleId(), target.districtId());
            RoleDemandScope demandScope = scopesByRoleDistrict.getOrDefault(
                rdKey,
                new RoleDemandScope(0L, List.of(), 0.0, Map.of())
            );
            AlignmentScopeParams scopeParams = new AlignmentScopeParams(
                target.roleId(),
                null,
                target.districtId(),
                defaultWindowMonths,
                defaultTopNSkills
            );
            CourseAlignmentResponse resp = buildCourseAlignmentResponse(
                target.courseId(),
                null,
                scopeParams,
                true,
                demandScope,
                courseSkillsMap.getOrDefault(target.courseId(), Map.of())
            );
            results.put(target, resp.coverageScore());
        }
        return results;
    }

    private Map<Long, Map<Long, String>> loadAllCourseSkills() {
        Map<Long, Map<Long, String>> courseSkillsMap = new HashMap<>();
        jdbcTemplate.query(
            "SELECT course_id, skill_id, taught_level FROM course_skill",
            rs -> {
                long cId = rs.getLong("course_id");
                long sId = rs.getLong("skill_id");
                String taughtLevel = rs.getString("taught_level");
                courseSkillsMap.computeIfAbsent(cId, k -> new HashMap<>()).put(sId, taughtLevel);
            }
        );
        return courseSkillsMap;
    }

    private AlignmentScopeParams validateRoleAndScope(
        Long roleId,
        Long districtId,
        Integer overrideTopN,
        Integer overrideWindowMonths
    ) {
        if (roleId == null) {
            throw new BadRequestException("role parameter is required");
        }

        // Validate role
        String roleName;
        try {
            roleName = jdbcTemplate.queryForObject(
                "SELECT name FROM role WHERE id = ?",
                String.class,
                roleId
            );
        } catch (EmptyResultDataAccessException e) {
            throw new ResourceNotFoundException("Role not found: " + roleId);
        }

        // Validate district (optional)
        if (districtId != null) {
            Integer count = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM district WHERE id = ?",
                Integer.class,
                districtId
            );
            if (count == null || count == 0) {
                throw new ResourceNotFoundException("District not found: " + districtId);
            }
        }

        int effectiveWindow = (overrideWindowMonths != null) ? overrideWindowMonths : defaultWindowMonths;
        if (effectiveWindow < 1) {
            throw new BadRequestException("windowMonths must be at least 1");
        }

        int effectiveTopN = (overrideTopN != null) ? overrideTopN : defaultTopNSkills;
        if (effectiveTopN < 1) {
            throw new BadRequestException("topN must be at least 1");
        }

        return new AlignmentScopeParams(roleId, roleName, districtId, effectiveWindow, effectiveTopN);
    }

    private RoleDemandScope loadRoleDemandScope(AlignmentScopeParams scope) {
        String latestMonth = jdbcTemplate.queryForObject(
            "SELECT MAX(\"month\") FROM demand_monthly",
            String.class
        );

        if (latestMonth == null) {
            return new RoleDemandScope(0L, List.of(), 0.0, Map.of());
        }

        YearMonth latest = YearMonth.parse(latestMonth);
        YearMonth start = latest.minusMonths(scope.effectiveWindow() - 1);
        String fromMonth = start.toString();
        String toMonth = latest.toString();
        Date fromDate = Date.valueOf(start.atDay(1));
        Date toDate = Date.valueOf(latest.atEndOfMonth());

        // Calculate total postings of role in scope (Rule 5: MAX(postings_total) grouped by cell, then sum)
        String totalPostingsSql;
        List<Object> totalParams = new ArrayList<>();
        if (scope.districtId() != null) {
            totalPostingsSql = "SELECT COALESCE(SUM(grp_total), 0) FROM (" +
                "SELECT MAX(postings_total) AS grp_total FROM demand_monthly " +
                "WHERE role_id = ? AND district_id = ? AND \"month\" >= ? AND \"month\" <= ? " +
                "GROUP BY district_id, role_id, \"month\") t";
            totalParams.add(scope.roleId());
            totalParams.add(scope.districtId());
            totalParams.add(fromMonth);
            totalParams.add(toMonth);
        } else {
            totalPostingsSql = "SELECT COALESCE(SUM(grp_total), 0) FROM (" +
                "SELECT MAX(postings_total) AS grp_total FROM demand_monthly " +
                "WHERE role_id = ? AND \"month\" >= ? AND \"month\" <= ? " +
                "GROUP BY district_id, role_id, \"month\") t";
            totalParams.add(scope.roleId());
            totalParams.add(fromMonth);
            totalParams.add(toMonth);
        }

        Long postingsInScopeObj = jdbcTemplate.queryForObject(
            totalPostingsSql,
            Long.class,
            totalParams.toArray()
        );
        long postingsInScope = (postingsInScopeObj != null) ? postingsInScopeObj : 0L;

        if (postingsInScope <= 0L) {
            return new RoleDemandScope(0L, List.of(), 0.0, Map.of());
        }

        // Skill postings in scope
        String skillSql;
        List<Object> skillParams = new ArrayList<>();
        if (scope.districtId() != null) {
            skillSql = "SELECT dm.skill_id, s.name, SUM(dm.postings_with_skill) AS postings_with_skill " +
                "FROM demand_monthly dm " +
                "JOIN skill s ON s.id = dm.skill_id " +
                "WHERE dm.role_id = ? AND dm.district_id = ? AND dm.\"month\" >= ? AND dm.\"month\" <= ? " +
                "GROUP BY dm.skill_id, s.name";
            skillParams.add(scope.roleId());
            skillParams.add(scope.districtId());
            skillParams.add(fromMonth);
            skillParams.add(toMonth);
        } else {
            skillSql = "SELECT dm.skill_id, s.name, SUM(dm.postings_with_skill) AS postings_with_skill " +
                "FROM demand_monthly dm " +
                "JOIN skill s ON s.id = dm.skill_id " +
                "WHERE dm.role_id = ? AND dm.\"month\" >= ? AND dm.\"month\" <= ? " +
                "GROUP BY dm.skill_id, s.name";
            skillParams.add(scope.roleId());
            skillParams.add(fromMonth);
            skillParams.add(toMonth);
        }

        List<SkillShareItem> roleSkills = jdbcTemplate.query(
            skillSql,
            (rs, rowNum) -> {
                long skillId = rs.getLong("skill_id");
                String skillName = rs.getString("name");
                long withSkill = rs.getLong("postings_with_skill");
                double demandShare = (double) withSkill / postingsInScope;
                return new SkillShareItem(skillId, skillName, demandShare);
            },
            skillParams.toArray()
        );

        // Sort all role skills by demandShare desc, tie break by name asc
        List<SkillShareItem> sortedRoleSkills = new ArrayList<>(roleSkills);
        sortedRoleSkills.sort(SHARE_COMPARATOR);

        // Top-N skills of the role
        List<SkillShareItem> topSkills = sortedRoleSkills.stream()
            .limit(scope.effectiveTopN())
            .toList();

        double sumTopDemandShare = topSkills.stream()
            .mapToDouble(SkillShareItem::demandShare)
            .sum();

        // Typical required_level per skill in the same scope and window (tie: lower level)
        Map<Long, LevelBest> bestLevelMap = new HashMap<>();
        if (!topSkills.isEmpty()) {
            String levelSql;
            List<Object> levelParams = new ArrayList<>();
            if (scope.districtId() != null) {
                levelSql = "SELECT ps.skill_id, ps.required_level, COUNT(*) AS cnt " +
                    "FROM posting_skill ps " +
                    "JOIN job_posting jp ON jp.id = ps.posting_id " +
                    "WHERE jp.role_id = ? AND jp.district_id = ? AND jp.posted_on >= ? AND jp.posted_on <= ? " +
                    "AND ps.required_level IS NOT NULL " +
                    "GROUP BY ps.skill_id, ps.required_level";
                levelParams.add(scope.roleId());
                levelParams.add(scope.districtId());
                levelParams.add(fromDate);
                levelParams.add(toDate);
            } else {
                levelSql = "SELECT ps.skill_id, ps.required_level, COUNT(*) AS cnt " +
                    "FROM posting_skill ps " +
                    "JOIN job_posting jp ON jp.id = ps.posting_id " +
                    "WHERE jp.role_id = ? AND jp.posted_on >= ? AND jp.posted_on <= ? " +
                    "AND ps.required_level IS NOT NULL " +
                    "GROUP BY ps.skill_id, ps.required_level";
                levelParams.add(scope.roleId());
                levelParams.add(fromDate);
                levelParams.add(toDate);
            }

            jdbcTemplate.query(levelSql, rs -> {
                long skillId = rs.getLong("skill_id");
                String reqLevel = rs.getString("required_level");
                long cnt = rs.getLong("cnt");
                bestLevelMap.put(skillId, pickBetterLevel(bestLevelMap.get(skillId), reqLevel, cnt));
            }, levelParams.toArray());
        }

        Map<Long, String> typicalRequiredLevels = new HashMap<>();
        for (Map.Entry<Long, LevelBest> e : bestLevelMap.entrySet()) {
            if (e.getValue() != null) {
                typicalRequiredLevels.put(e.getKey(), e.getValue().level());
            }
        }

        return new RoleDemandScope(postingsInScope, topSkills, sumTopDemandShare, typicalRequiredLevels);
    }

    private CourseAlignmentResponse buildCourseAlignmentResponse(
        long courseId,
        String courseName,
        AlignmentScopeParams scope,
        boolean roleLinkedToCourse,
        RoleDemandScope demandScope,
        Map<Long, String> courseSkillLevels
    ) {
        if (demandScope.postingsInScope() <= 0L) {
            return new CourseAlignmentResponse(
                courseId, courseName, scope.roleId(), scope.roleName(), scope.districtId(),
                scope.effectiveWindow(), scope.effectiveTopN(), 0L, roleLinkedToCourse,
                0.0, List.of(), List.of()
            );
        }

        List<SkillShareItem> coveredSkills = new ArrayList<>();
        List<SkillShareItem> missingSkills = new ArrayList<>();

        for (SkillShareItem item : demandScope.topSkills()) {
            String requiredLevel = demandScope.typicalRequiredLevels().get(item.skillId());
            boolean isTaught = courseSkillLevels.containsKey(item.skillId());
            String taughtLevel = isTaught ? courseSkillLevels.get(item.skillId()) : null;

            if (isTaught) {
                if (isLevelMet(taughtLevel, requiredLevel)) {
                    coveredSkills.add(new SkillShareItem(
                        item.skillId(),
                        item.name(),
                        item.demandShare(),
                        taughtLevel,
                        requiredLevel,
                        false
                    ));
                } else {
                    missingSkills.add(new SkillShareItem(
                        item.skillId(),
                        item.name(),
                        item.demandShare(),
                        taughtLevel,
                        requiredLevel,
                        true
                    ));
                }
            } else {
                missingSkills.add(new SkillShareItem(
                    item.skillId(),
                    item.name(),
                    item.demandShare(),
                    null,
                    requiredLevel,
                    false
                ));
            }
        }

        coveredSkills.sort(SHARE_COMPARATOR);
        missingSkills.sort(SHARE_COMPARATOR);

        double sumCoveredDemandShare = coveredSkills.stream()
            .mapToDouble(SkillShareItem::demandShare)
            .sum();

        double coverageScore = (demandScope.sumTopDemandShare() > 0.0)
            ? (sumCoveredDemandShare / demandScope.sumTopDemandShare()) * 100.0
            : 0.0;

        return new CourseAlignmentResponse(
            courseId,
            courseName,
            scope.roleId(),
            scope.roleName(),
            scope.districtId(),
            scope.effectiveWindow(),
            scope.effectiveTopN(),
            demandScope.postingsInScope(),
            roleLinkedToCourse,
            coverageScore,
            coveredSkills,
            missingSkills
        );
    }
}

