package com.skillpath.backend.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.util.List;

public record CourseSuggestionsResponse(
    @JsonProperty("districtId") Long districtId,
    @JsonProperty("districtName") String districtName,
    @JsonProperty("windowMonths") int windowMonths,
    @JsonProperty("latestOfferingYear") Integer latestOfferingYear,
    @JsonProperty("candidateCount") int candidateCount,
    @JsonProperty("insufficientDataCount") int insufficientDataCount,
    @JsonProperty("items") List<CourseSuggestionItem> items,
    @JsonProperty("synthetic") boolean synthetic
) {}
