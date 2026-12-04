package com.skillpath.backend.dto;

import com.fasterxml.jackson.annotation.JsonProperty;

public record CourseSuggestionRoleItem(
    @JsonProperty("roleId") Long roleId,
    @JsonProperty("roleName") String roleName,
    @JsonProperty("openings") double openings,
    @JsonProperty("supply") int supply,
    @JsonProperty("unmet") double unmet
) {}
