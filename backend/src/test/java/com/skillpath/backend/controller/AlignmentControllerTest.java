package com.skillpath.backend.controller;

import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.is;
import static org.hamcrest.Matchers.lessThanOrEqualTo;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;
import com.skillpath.backend.dto.CourseAlignmentResponse;
import com.skillpath.backend.dto.SkillGapResponse;
import com.skillpath.backend.generator.CourseGenerator;
import com.skillpath.backend.generator.DataGenerator;
import java.util.List;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

@Tag("slow")
@SpringBootTest
class AlignmentControllerTest {

    @Autowired
    private AlignmentController alignmentController;

    @Autowired
    private CourseController courseController;

    @Autowired
    private DataGenerator dataGenerator;

    @Autowired
    private CourseGenerator courseGenerator;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    private final ObjectMapper objectMapper = new ObjectMapper();

    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        mockMvc = MockMvcBuilders.standaloneSetup(alignmentController, courseController).build();
        cleanTables();
        dataGenerator.run();
        courseGenerator.run();
    }

    @AfterEach
    void tearDown() {
        cleanTables();
    }

    private void cleanTables() {
        jdbcTemplate.execute("DELETE FROM placement_outcome");
        jdbcTemplate.execute("DELETE FROM course_offering");
        jdbcTemplate.execute("DELETE FROM course_role");
        jdbcTemplate.execute("DELETE FROM course_skill");
        jdbcTemplate.execute("DELETE FROM course");
        jdbcTemplate.execute("DELETE FROM demand_monthly");
        jdbcTemplate.execute("DELETE FROM posting_skill");
        jdbcTemplate.execute("DELETE FROM job_posting");
        jdbcTemplate.execute("DELETE FROM skill_alias");
        jdbcTemplate.execute("DELETE FROM skill");
        jdbcTemplate.execute("DELETE FROM role");
        jdbcTemplate.execute("DELETE FROM district");
    }

    @Test
    void getAlignmentGapsReturnsTop10SkillsWithValidFields() throws Exception {
        mockMvc.perform(get("/api/alignment/gaps"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$", hasSize(10)))
            .andExpect(jsonPath("$[0].name").isString())
            .andExpect(jsonPath("$[0].demand_share").isNumber())
            .andExpect(jsonPath("$[0].course_coverage").isNumber())
            .andExpect(jsonPath("$[0].growth_factor").isNumber())
            .andExpect(jsonPath("$[0].gap_score").isNumber());
    }

    @Test
    void getAlignmentGapsWithDistrictScopesToDistrictAndUnknownReturns404() throws Exception {
        String nationalJson = mockMvc.perform(get("/api/alignment/gaps"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$", hasSize(10)))
            .andReturn()
            .getResponse()
            .getContentAsString();

        List<SkillGapResponse> nationalGaps = objectMapper.readValue(
            nationalJson,
            new TypeReference<List<SkillGapResponse>>() {}
        );

        List<Long> districtIds = jdbcTemplate.queryForList(
            "SELECT id FROM district ORDER BY id ASC",
            Long.class
        );
        assertFalse(districtIds.isEmpty());

        boolean foundDifferentDistrict = false;
        for (Long districtId : districtIds) {
            String districtJson = mockMvc.perform(get("/api/alignment/gaps").param("district", districtId.toString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(lessThanOrEqualTo(10))))
                .andReturn()
                .getResponse()
                .getContentAsString();

            List<SkillGapResponse> districtGaps = objectMapper.readValue(
                districtJson,
                new TypeReference<List<SkillGapResponse>>() {}
            );
            if (!districtGaps.equals(nationalGaps)) {
                foundDifferentDistrict = true;
                break;
            }
        }
        assertTrue(foundDifferentDistrict, "Expected at least one district to differ from national skill gaps");

        mockMvc.perform(get("/api/alignment/gaps").param("district", "999999"))
            .andExpect(status().isNotFound())
            .andExpect(jsonPath("$.message", is("District not found: 999999")));
    }

    @Test
    void getBulkCourseAlignmentsMatchesSingleEndpointAcrossCombinationsAndSortedById() throws Exception {
        List<Long> roleIds = jdbcTemplate.queryForList("SELECT id FROM role ORDER BY id ASC", Long.class);
        List<Long> districtIds = jdbcTemplate.queryForList("SELECT id FROM district ORDER BY id ASC", Long.class);
        List<Long> expectedCourseIds = jdbcTemplate.queryForList("SELECT id FROM course ORDER BY id ASC", Long.class);

        assertTrue(roleIds.size() >= 2);
        assertTrue(districtIds.size() >= 2);
        assertFalse(expectedCourseIds.isEmpty());

        List<Long[]> combinations = List.of(
            new Long[]{roleIds.get(0), districtIds.get(0)},
            new Long[]{roleIds.get(0), districtIds.get(1)},
            new Long[]{roleIds.get(1), districtIds.get(0)},
            new Long[]{roleIds.get(0), null}
        );

        for (Long[] combo : combinations) {
            Long roleId = combo[0];
            Long districtId = combo[1];

            var bulkRequest = get("/api/alignment/courses").param("role", roleId.toString());
            if (districtId != null) {
                bulkRequest.param("district", districtId.toString());
            }

            String bulkJson = mockMvc.perform(bulkRequest)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(expectedCourseIds.size())))
                .andReturn()
                .getResponse()
                .getContentAsString();

            List<CourseAlignmentResponse> bulkResponses = objectMapper.readValue(
                bulkJson,
                new TypeReference<List<CourseAlignmentResponse>>() {}
            );

            // Verify one entry per course, sorted by courseId ascending
            List<Long> actualCourseIds = bulkResponses.stream()
                .map(CourseAlignmentResponse::courseId)
                .toList();
            assertEquals(expectedCourseIds, actualCourseIds);

            for (CourseAlignmentResponse bulkItem : bulkResponses) {
                var singleRequest = get("/api/courses/" + bulkItem.courseId() + "/alignment")
                    .param("role", roleId.toString());
                if (districtId != null) {
                    singleRequest.param("district", districtId.toString());
                }

                String singleJson = mockMvc.perform(singleRequest)
                    .andExpect(status().isOk())
                    .andReturn()
                    .getResponse()
                    .getContentAsString();

                CourseAlignmentResponse singleItem = objectMapper.readValue(singleJson, CourseAlignmentResponse.class);
                assertEquals(singleItem.coverageScore(), bulkItem.coverageScore(), 1e-9);
                assertEquals(singleItem.coveredSkills(), bulkItem.coveredSkills());
                assertEquals(singleItem.missingSkills(), bulkItem.missingSkills());
                assertEquals(singleItem, bulkItem);
            }
        }
    }

    @Test
    void getBulkCourseAlignmentsValidatesParametersLikeSingleEndpoint() throws Exception {
        Long validRoleId = jdbcTemplate.queryForObject("SELECT MIN(id) FROM role", Long.class);

        // Missing role -> 400
        mockMvc.perform(get("/api/alignment/courses"))
            .andExpect(status().isBadRequest())
            .andExpect(jsonPath("$.message", is("role parameter is required")));

        // Unknown role -> 404
        mockMvc.perform(get("/api/alignment/courses").param("role", "999999"))
            .andExpect(status().isNotFound())
            .andExpect(jsonPath("$.message", is("Role not found: 999999")));

        // Unknown district -> 404
        mockMvc.perform(get("/api/alignment/courses")
                .param("role", validRoleId.toString())
                .param("district", "999999"))
            .andExpect(status().isNotFound())
            .andExpect(jsonPath("$.message", is("District not found: 999999")));
    }
}
