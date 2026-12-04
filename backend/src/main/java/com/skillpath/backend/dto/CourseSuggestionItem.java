package com.skillpath.backend.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.util.List;

public record CourseSuggestionItem(
    @JsonProperty("courseId") Long courseId,
    @JsonProperty("courseName") String courseName,
    @JsonProperty("coverage") double coverage,
    @JsonProperty("openings") double openings,
    @JsonProperty("supply") int supply,
    @JsonProperty("unmetOpenings") double unmetOpenings,
    @JsonProperty("score") double score,
    @JsonProperty("suggestedSeats") int suggestedSeats,
    @JsonProperty("trainersNeeded") int trainersNeeded,
    @JsonProperty("roles") List<CourseSuggestionRoleItem> roles
) {}
