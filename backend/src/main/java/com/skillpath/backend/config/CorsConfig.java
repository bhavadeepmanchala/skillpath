package com.skillpath.backend.config;

import java.util.Arrays;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Configuration
public class CorsConfig implements WebMvcConfigurer {

    private final String[] allowedOrigins;

    public CorsConfig(@Value("${skillpath.cors.allowed-origins}") String allowedOriginsProperty) {
        if (allowedOriginsProperty == null) {
            throw new IllegalArgumentException("skillpath.cors.allowed-origins must not be empty");
        }
        List<String> parsed = Arrays.stream(allowedOriginsProperty.split(","))
            .map(String::trim)
            .filter(s -> !s.isEmpty())
            .toList();
        if (parsed.isEmpty()) {
            throw new IllegalArgumentException("skillpath.cors.allowed-origins must not be empty");
        }
        if (parsed.contains("*")) {
            throw new IllegalArgumentException("skillpath.cors.allowed-origins must not contain '*'");
        }
        this.allowedOrigins = parsed.toArray(String[]::new);
    }

    String[] getAllowedOrigins() {
        return allowedOrigins.clone();
    }

    @Override
    public void addCorsMappings(CorsRegistry registry) {
        registry.addMapping("/api/**")
            .allowedOrigins(allowedOrigins)
            .allowedMethods("GET", "HEAD", "POST", "OPTIONS")
            .allowedHeaders("Content-Type", "X-Employer-Key")
            .allowCredentials(false);
    }
}
