package com.skillpath.backend.controller;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import com.skillpath.backend.generator.CourseGenerator;
import com.skillpath.backend.generator.DataGenerator;
import com.skillpath.backend.service.CourseSuggestionService;
import com.skillpath.backend.service.OversupplyService;
import com.skillpath.backend.service.SeedStatus;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

@Tag("slow")
@SpringBootTest
class CourseSuggestionSeededIntegrationTest {

    @Autowired
    private PlanController planController;

    @Autowired
    private DataGenerator dataGenerator;

    @Autowired
    private CourseGenerator courseGenerator;

    @Autowired
    private CourseSuggestionService courseSuggestionService;

    @Autowired
    private OversupplyService oversupplyService;

    @Autowired
    private SeedStatus seedStatus;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Value("${skillpath.flags.min-openings:20}")
    private int minOpenings;

    @Value("${skillpath.suggestions.min-coverage:40.0}")
    private double minCoverage;

    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        mockMvc = MockMvcBuilders.standaloneSetup(planController).build();
        cleanTables();
        courseSuggestionService.clearCache();
        oversupplyService.clearCache();
        dataGenerator.run();
        courseGenerator.run();
        seedStatus.setReady();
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

    @Test
    void seededAhmedabadAndAnotherDistrictAreDeterministicAndMeetThresholds() throws Exception {
        MvcResult ahmedabadFirst = mockMvc.perform(get("/api/districts/15/course-suggestions"))
            .andExpect(status().isOk())
            .andReturn();
        MvcResult ahmedabadSecond = mockMvc.perform(get("/api/districts/15/course-suggestions"))
            .andExpect(status().isOk())
            .andReturn();

        String ahmedabadJson1 = ahmedabadFirst.getResponse().getContentAsString();
        String ahmedabadJson2 = ahmedabadSecond.getResponse().getContentAsString();
        assertThat(ahmedabadJson1).isEqualTo(ahmedabadJson2);

        Number ahmedabadDistrictId = JsonPath.read(ahmedabadJson1, "$.districtId");
        assertThat(ahmedabadDistrictId.longValue()).isEqualTo(15L);
        assertThat((String) JsonPath.read(ahmedabadJson1, "$.districtName")).isEqualTo("Ahmedabad");
        assertThat((Boolean) JsonPath.read(ahmedabadJson1, "$.synthetic")).isTrue();
        List<Map<String, Object>> ahmedabadItems = JsonPath.read(ahmedabadJson1, "$.items");
        for (Map<String, Object> item : ahmedabadItems) {
            assertThat(((Number) item.get("unmetOpenings")).doubleValue()).isGreaterThanOrEqualTo(minOpenings);
            assertThat(((Number) item.get("coverage")).doubleValue()).isGreaterThanOrEqualTo(minCoverage);
        }

        MvcResult district1First = mockMvc.perform(get("/api/districts/1/course-suggestions"))
            .andExpect(status().isOk())
            .andReturn();
        MvcResult district1Second = mockMvc.perform(get("/api/districts/1/course-suggestions"))
            .andExpect(status().isOk())
            .andReturn();

        String d1Json1 = district1First.getResponse().getContentAsString();
        String d1Json2 = district1Second.getResponse().getContentAsString();
        assertThat(d1Json1).isEqualTo(d1Json2);

        Number d1DistrictId = JsonPath.read(d1Json1, "$.districtId");
        assertThat(d1DistrictId.longValue()).isEqualTo(1L);
        assertThat((Boolean) JsonPath.read(d1Json1, "$.synthetic")).isTrue();
        List<Map<String, Object>> d1Items = JsonPath.read(d1Json1, "$.items");
        for (Map<String, Object> item : d1Items) {
            assertThat(((Number) item.get("unmetOpenings")).doubleValue()).isGreaterThanOrEqualTo(minOpenings);
            assertThat(((Number) item.get("coverage")).doubleValue()).isGreaterThanOrEqualTo(minCoverage);
        }
    }
}
