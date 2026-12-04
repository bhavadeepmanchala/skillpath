package com.skillpath.backend.controller;

import static org.hamcrest.Matchers.closeTo;
import static org.hamcrest.Matchers.empty;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.is;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.skillpath.backend.service.CourseSuggestionService;
import com.skillpath.backend.service.OversupplyService;
import com.skillpath.backend.service.SeedStatus;
import java.time.LocalDate;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

@SpringBootTest
class CourseSuggestionControllerTest {

    private static final double TOLERANCE = 1e-4;

    @Autowired
    private PlanController planController;

    @Autowired
    private CourseSuggestionService courseSuggestionService;

    @Autowired
    private OversupplyService oversupplyService;

    @Autowired
    private SeedStatus seedStatus;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        mockMvc = MockMvcBuilders.standaloneSetup(planController).build();
        cleanTables();
        courseSuggestionService.clearCache();
        oversupplyService.clearCache();
        seedStatus.setPhase(seedStatus.isSeedProfileActive() ? SeedStatus.PHASE_SEEDING : SeedStatus.PHASE_EMPTY);
        seedBaseHandBuiltDataset();
    }

    @AfterEach
    void tearDown() {
        cleanTables();
        courseSuggestionService.clearCache();
        oversupplyService.clearCache();
        seedStatus.setPhase(seedStatus.isSeedProfileActive() ? SeedStatus.PHASE_SEEDING : SeedStatus.PHASE_EMPTY);
    }

    private void cleanTables() {
        jdbcTemplate.execute("DELETE FROM posting_skill");
        jdbcTemplate.execute("DELETE FROM job_posting");
        jdbcTemplate.execute("DELETE FROM placement_outcome");
        jdbcTemplate.execute("DELETE FROM course_offering");
        jdbcTemplate.execute("DELETE FROM course_role");
        jdbcTemplate.execute("DELETE FROM course_skill");
        jdbcTemplate.execute("DELETE FROM course");
        jdbcTemplate.execute("DELETE FROM demand_monthly");
        jdbcTemplate.execute("DELETE FROM employer_validation");
        jdbcTemplate.execute("DELETE FROM role");
        jdbcTemplate.execute("DELETE FROM district");
        jdbcTemplate.execute("DELETE FROM skill_alias");
        jdbcTemplate.execute("DELETE FROM skill");
    }

    /**
     * Hand-built dataset for core suggestion rules:
     * District 1: District Alpha
     * Roles:
     *   1: Role Alpha -> 100 postings in D1 (within 12-month window)
     *   2: Role Beta  -> 10 postings in D1 (below minOpenings=20)
     * Skills (in demand_monthly for month 2026-09, postings_total=100):
     *   1: Skill 1 -> postings_with_skill = 80 (80% demand share)
     *   2: Skill 2 -> postings_with_skill = 20 (20% demand share)
     *
     * Courses:
     *   1: Course Offered (OFFERED in D1 in 2026: seats=30, trainers=2), linked to Role 1
     *      -> supply(Role 1, D1) = 30, unmet(Role 1, D1) = 100 - 30 = 70
     *      -> supply(Role 2, D1) = 0,  unmet(Role 2, D1) = 10
     *   2: Candidate Good (NOT offered in D1), linked to Role 1, teaches Skill 1 (coverage = 80.0%)
     *      -> openings=100 (>=20), supply=30, unmetOpenings=70 (>=20), coverage=80.0 (>=40.0) -> SUGGESTED
     *      -> score = 70 * 80.0 / 100 = 56.0
     *      -> suggestedSeats = ceil(70 * 1.0) = 70
     *      -> trainersNeeded = ceil(70 / 25.0) = 3
     *   3: Candidate LowCoverage (NOT offered in D1), linked to Role 1, teaches Skill 2 (coverage = 20.0%)
     *      -> openings=100 (>=20), unmetOpenings=70 (>=20), coverage=20.0 (<40.0) -> NOT SUGGESTED
     *   4: Candidate LowOpenings (NOT offered in D1), linked to Role 2, teaches Skill 1 (coverage = 80.0%)
     *      -> openings=10 (<20) -> NOT SUGGESTED, counted in insufficientDataCount (1)
     */
    private void seedBaseHandBuiltDataset() {
        jdbcTemplate.execute("INSERT INTO district (id, name, state) VALUES (1, 'District Alpha', 'State 1')");

        jdbcTemplate.execute("INSERT INTO role (id, name, sector) VALUES (1, 'Role Alpha', 'IT')");
        jdbcTemplate.execute("INSERT INTO role (id, name, sector) VALUES (2, 'Role Beta', 'IT')");

        jdbcTemplate.execute("INSERT INTO skill (id, name, category) VALUES (1, 'Skill 1', 'Core')");
        jdbcTemplate.execute("INSERT INTO skill (id, name, category) VALUES (2, 'Skill 2', 'Secondary')");

        // Course 1: Offered
        jdbcTemplate.execute("INSERT INTO course (id, name, sector, duration_weeks) VALUES (1, 'Course Offered', 'IT', 12)");
        jdbcTemplate.execute("INSERT INTO course_role (course_id, role_id) VALUES (1, 1)");
        jdbcTemplate.execute("INSERT INTO course_skill (course_id, skill_id, taught_level) VALUES (1, 1, 'intermediate')");
        jdbcTemplate.execute("INSERT INTO course_offering (course_id, district_id, \"year\", seats, trainers) VALUES (1, 1, 2026, 30, 2)");

        // Course 2: Candidate Good
        jdbcTemplate.execute("INSERT INTO course (id, name, sector, duration_weeks) VALUES (2, 'Candidate Good', 'IT', 12)");
        jdbcTemplate.execute("INSERT INTO course_role (course_id, role_id) VALUES (2, 1)");
        jdbcTemplate.execute("INSERT INTO course_skill (course_id, skill_id, taught_level) VALUES (2, 1, 'intermediate')");

        // Course 3: Candidate LowCoverage
        jdbcTemplate.execute("INSERT INTO course (id, name, sector, duration_weeks) VALUES (3, 'Candidate LowCoverage', 'IT', 12)");
        jdbcTemplate.execute("INSERT INTO course_role (course_id, role_id) VALUES (3, 1)");
        jdbcTemplate.execute("INSERT INTO course_skill (course_id, skill_id, taught_level) VALUES (3, 2, 'intermediate')");

        // Course 4: Candidate LowOpenings
        jdbcTemplate.execute("INSERT INTO course (id, name, sector, duration_weeks) VALUES (4, 'Candidate LowOpenings', 'IT', 12)");
        jdbcTemplate.execute("INSERT INTO course_role (course_id, role_id) VALUES (4, 2)");
        jdbcTemplate.execute("INSERT INTO course_skill (course_id, skill_id, taught_level) VALUES (4, 1, 'intermediate')");

        // Demand monthly for alignment coverage (latest month 2026-09)
        jdbcTemplate.execute("INSERT INTO demand_monthly (district_id, role_id, skill_id, \"month\", postings_total, postings_with_skill) VALUES (1, 1, 1, '2026-09', 100, 80)");
        jdbcTemplate.execute("INSERT INTO demand_monthly (district_id, role_id, skill_id, \"month\", postings_total, postings_with_skill) VALUES (1, 1, 2, '2026-09', 100, 20)");
        jdbcTemplate.execute("INSERT INTO demand_monthly (district_id, role_id, skill_id, \"month\", postings_total, postings_with_skill) VALUES (1, 2, 1, '2026-09', 10, 8)");
        jdbcTemplate.execute("INSERT INTO demand_monthly (district_id, role_id, skill_id, \"month\", postings_total, postings_with_skill) VALUES (1, 2, 2, '2026-09', 10, 2)");

        // Job postings in window ending 2026-09-15
        insertPostings(1, 1, 100, LocalDate.of(2026, 9, 15));
        insertPostings(1, 2, 10, LocalDate.of(2026, 9, 15));
    }

    private void insertPostings(long districtId, long roleId, int count, LocalDate postedOn) {
        for (int i = 0; i < count; i++) {
            jdbcTemplate.update(
                "INSERT INTO job_posting (role_id, district_id, posted_on, level) VALUES (?, ?, ?, ?)",
                roleId,
                districtId,
                java.sql.Date.valueOf(postedOn),
                "entry"
            );
        }
    }

    @Test
    void handBuiltDatasetReturnsExpectedSuggestionAndCounts() throws Exception {
        mockMvc.perform(get("/api/districts/1/course-suggestions"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.districtId", is(1)))
            .andExpect(jsonPath("$.districtName", is("District Alpha")))
            .andExpect(jsonPath("$.windowMonths", is(12)))
            .andExpect(jsonPath("$.latestOfferingYear", is(2026)))
            .andExpect(jsonPath("$.candidateCount", is(3)))
            .andExpect(jsonPath("$.insufficientDataCount", is(1)))
            .andExpect(jsonPath("$.synthetic", is(true)))
            .andExpect(jsonPath("$.items", hasSize(1)))
            .andExpect(jsonPath("$.items[0].courseId", is(2)))
            .andExpect(jsonPath("$.items[0].courseName", is("Candidate Good")))
            .andExpect(jsonPath("$.items[0].coverage", closeTo(80.0, TOLERANCE)))
            .andExpect(jsonPath("$.items[0].openings", closeTo(100.0, TOLERANCE)))
            .andExpect(jsonPath("$.items[0].supply", is(30)))
            .andExpect(jsonPath("$.items[0].unmetOpenings", closeTo(70.0, TOLERANCE)))
            .andExpect(jsonPath("$.items[0].score", closeTo(56.0, TOLERANCE)))
            .andExpect(jsonPath("$.items[0].suggestedSeats", is(70)))
            .andExpect(jsonPath("$.items[0].trainersNeeded", is(3)))
            .andExpect(jsonPath("$.items[0].roles", hasSize(1)))
            .andExpect(jsonPath("$.items[0].roles[0].roleId", is(1)))
            .andExpect(jsonPath("$.items[0].roles[0].roleName", is("Role Alpha")))
            .andExpect(jsonPath("$.items[0].roles[0].openings", closeTo(100.0, TOLERANCE)))
            .andExpect(jsonPath("$.items[0].roles[0].supply", is(30)))
            .andExpect(jsonPath("$.items[0].roles[0].unmet", closeTo(70.0, TOLERANCE)));
    }

    @Test
    void rankingOrderTieBreakAndMaxItemsCap() throws Exception {
        // Add 6 more eligible candidates (courses 5..10):
        // Course 5: teaches Skill 1 & 2 (100% cov), Role 1 -> score = 70 * 100 / 100 = 70.0 (highest)
        // Course 6: teaches Skill 1 (80% cov), Role 1 -> score = 56.0 (ties with Course 2 -> Course 2 comes before Course 6)
        // Courses 7, 8, 9, 10: teach Skill 1 (80% cov), Role 1 -> score = 56.0
        // Eligible sorted: Course 5 (70.0), Course 2 (56.0), Course 6 (56.0), Course 7 (56.0), Course 8 (56.0) [capped at 5]
        for (int id = 5; id <= 10; id++) {
            jdbcTemplate.update(
                "INSERT INTO course (id, name, sector, duration_weeks) VALUES (?, ?, 'IT', 12)",
                id,
                "Candidate " + id
            );
            jdbcTemplate.update("INSERT INTO course_role (course_id, role_id) VALUES (?, 1)", id);
            jdbcTemplate.update("INSERT INTO course_skill (course_id, skill_id, taught_level) VALUES (?, 1, 'intermediate')", id);
        }
        jdbcTemplate.execute("INSERT INTO course_skill (course_id, skill_id, taught_level) VALUES (5, 2, 'intermediate')");

        mockMvc.perform(get("/api/districts/1/course-suggestions"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.items", hasSize(5)))
            .andExpect(jsonPath("$.items[0].courseId", is(5)))
            .andExpect(jsonPath("$.items[0].score", closeTo(70.0, TOLERANCE)))
            .andExpect(jsonPath("$.items[1].courseId", is(2)))
            .andExpect(jsonPath("$.items[2].courseId", is(6)))
            .andExpect(jsonPath("$.items[3].courseId", is(7)))
            .andExpect(jsonPath("$.items[4].courseId", is(8)));
    }

    @Test
    void candidateFeedingTwoRolesAggregatesOpeningsSupplyAndUnmet() throws Exception {
        // Give Role 2 40 more postings -> total Role 2 postings = 50, supply = 0, unmet = 50.
        // Add Course 5 linked to both Role 1 and Role 2, teaching Skill 1 (80% cov on both -> avg 80%).
        // openings = 100 + 50 = 150, supply = 30 + 0 = 30, unmetOpenings = 70 + 50 = 120.
        // score = 120 * 80.0 / 100 = 96.0 (ranks #1 above Course 2's 56.0).
        // suggestedSeats = 120, trainersNeeded = ceil(120 / 25.0) = 5.
        insertPostings(1, 2, 40, LocalDate.of(2026, 9, 15));

        jdbcTemplate.execute("INSERT INTO course (id, name, sector, duration_weeks) VALUES (5, 'Dual Role Course', 'IT', 16)");
        jdbcTemplate.execute("INSERT INTO course_role (course_id, role_id) VALUES (5, 1)");
        jdbcTemplate.execute("INSERT INTO course_role (course_id, role_id) VALUES (5, 2)");
        jdbcTemplate.execute("INSERT INTO course_skill (course_id, skill_id, taught_level) VALUES (5, 1, 'intermediate')");

        mockMvc.perform(get("/api/districts/1/course-suggestions"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.items[0].courseId", is(5)))
            .andExpect(jsonPath("$.items[0].openings", closeTo(150.0, TOLERANCE)))
            .andExpect(jsonPath("$.items[0].supply", is(30)))
            .andExpect(jsonPath("$.items[0].unmetOpenings", closeTo(120.0, TOLERANCE)))
            .andExpect(jsonPath("$.items[0].coverage", closeTo(80.0, TOLERANCE)))
            .andExpect(jsonPath("$.items[0].score", closeTo(96.0, TOLERANCE)))
            .andExpect(jsonPath("$.items[0].suggestedSeats", is(120)))
            .andExpect(jsonPath("$.items[0].trainersNeeded", is(5)))
            .andExpect(jsonPath("$.items[0].roles", hasSize(2)))
            .andExpect(jsonPath("$.items[0].roles[0].roleId", is(1)))
            .andExpect(jsonPath("$.items[0].roles[1].roleId", is(2)));
    }

    @Test
    void districtWhereSupplyExceedsOpeningsReturnsEmptyList() throws Exception {
        // District 2: Course 1 offered with 150 seats (exceeds 100 openings for Role 1).
        // Candidate courses (2, 3, 4) have 0 unmet openings on Role 1 and <20 openings on Role 2.
        jdbcTemplate.execute("INSERT INTO district (id, name, state) VALUES (2, 'District Beta', 'State 2')");
        jdbcTemplate.execute("INSERT INTO course_offering (course_id, district_id, \"year\", seats, trainers) VALUES (1, 2, 2026, 150, 6)");
        jdbcTemplate.execute("INSERT INTO demand_monthly (district_id, role_id, skill_id, \"month\", postings_total, postings_with_skill) VALUES (2, 1, 1, '2026-09', 100, 80)");
        insertPostings(2, 1, 100, LocalDate.of(2026, 9, 15));

        mockMvc.perform(get("/api/districts/2/course-suggestions"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.districtId", is(2)))
            .andExpect(jsonPath("$.items", empty()));
    }

    @Test
    void unknownDistrictReturns404() throws Exception {
        mockMvc.perform(get("/api/districts/999/course-suggestions"))
            .andExpect(status().isNotFound())
            .andExpect(jsonPath("$.error", is("District not found: 999")));
    }

    @Test
    void returns503WithRetryAfterWhenNotReady() throws Exception {
        // Empty demand_monthly makes ReadinessService return ready=false when seed profile is not active,
        // and PHASE_SEEDING makes it return ready=false when seed profile is active.
        jdbcTemplate.execute("DELETE FROM demand_monthly");
        seedStatus.setSeeding();

        mockMvc.perform(get("/api/districts/1/course-suggestions"))
            .andExpect(status().isServiceUnavailable())
            .andExpect(header().string("Retry-After", "5"))
            .andExpect(jsonPath("$.error", is("Data is still loading, try again shortly")));
    }
}
