package com.skillpath.backend.dto;

public record SkillShareItem(
    Long skillId,
    String name,
    Double demandShare,
    String taughtLevel,
    String requiredLevel,
    Boolean levelTooLow
) {
    public SkillShareItem(Long skillId, String name, Double demandShare) {
        this(skillId, name, demandShare, null, null, false);
    }
}

