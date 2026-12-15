package com.skillpath.backend.controller;

import com.skillpath.backend.dto.CourseAlignmentResponse;
import com.skillpath.backend.dto.SkillGapResponse;
import com.skillpath.backend.exception.BadRequestException;
import com.skillpath.backend.exception.ResourceNotFoundException;
import com.skillpath.backend.service.AlignmentService;
import com.skillpath.backend.service.CourseService;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.CrossOrigin;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/alignment")
@CrossOrigin(origins = "*")
public class AlignmentController {

    private final AlignmentService alignmentService;
    private final CourseService courseService;

    public AlignmentController(AlignmentService alignmentService, CourseService courseService) {
        this.alignmentService = alignmentService;
        this.courseService = courseService;
    }

    @GetMapping("/gaps")
    public List<SkillGapResponse> getAlignmentGaps(
        @RequestParam(name = "district", required = false) Long district,
        @RequestParam(name = "districtId", required = false) Long districtId
    ) {
        Long effectiveDistrictId = district != null ? district : districtId;
        return alignmentService.getTopSkillGaps(10, effectiveDistrictId);
    }

    @GetMapping("/courses")
    public List<CourseAlignmentResponse> getAllCourseAlignments(
        @RequestParam(name = "role", required = false) Long role,
        @RequestParam(name = "roleId", required = false) Long roleId,
        @RequestParam(name = "district", required = false) Long district,
        @RequestParam(name = "districtId", required = false) Long districtId,
        @RequestParam(name = "topN", required = false) Integer topN,
        @RequestParam(name = "windowMonths", required = false) Integer windowMonths
    ) {
        Long effectiveRoleId = role != null ? role : roleId;
        Long effectiveDistrictId = district != null ? district : districtId;
        return courseService.getAllCourseAlignments(effectiveRoleId, effectiveDistrictId, topN, windowMonths);
    }

    @ExceptionHandler(BadRequestException.class)
    public ResponseEntity<Map<String, Object>> handleBadRequest(BadRequestException ex) {
        return ResponseEntity.badRequest().body(Map.of(
            "error", ex.getMessage(),
            "message", ex.getMessage()
        ));
    }

    @ExceptionHandler(ResourceNotFoundException.class)
    public ResponseEntity<Map<String, Object>> handleNotFound(ResourceNotFoundException ex) {
        return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of(
            "error", ex.getMessage(),
            "message", ex.getMessage()
        ));
    }
}
