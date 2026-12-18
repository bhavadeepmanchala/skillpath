package com.skillpath.backend.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpHeaders;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

@SpringBootTest
class CorsConfigTest {

    @Autowired
    private WebApplicationContext wac;

    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        mockMvc = MockMvcBuilders.webAppContextSetup(wac).build();
    }

    @Test
    void allowedOriginGetsExactAccessControlAllowOriginHeader() throws Exception {
        mockMvc.perform(get("/api/ready")
                .header(HttpHeaders.ORIGIN, "http://localhost:3000"))
            .andExpect(status().isOk())
            .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN, "http://localhost:3000"));
    }

    @Test
    void disallowedOriginGets403AndNoAllowOriginHeader() throws Exception {
        mockMvc.perform(get("/api/ready")
                .header(HttpHeaders.ORIGIN, "https://evil.example.com"))
            .andExpect(status().isForbidden())
            .andExpect(header().doesNotExist(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN));
    }

    @Test
    void preflightPostValidationsWorksForAllowedOriginAndRefusedForDisallowed() throws Exception {
        mockMvc.perform(options("/api/validations")
                .header(HttpHeaders.ORIGIN, "http://127.0.0.1:3000")
                .header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "POST")
                .header(HttpHeaders.ACCESS_CONTROL_REQUEST_HEADERS, "content-type, x-employer-key"))
            .andExpect(status().isOk())
            .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN, "http://127.0.0.1:3000"))
            .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_HEADERS, "content-type, x-employer-key"));

        mockMvc.perform(options("/api/validations")
                .header(HttpHeaders.ORIGIN, "https://evil.example.com")
                .header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "POST")
                .header(HttpHeaders.ACCESS_CONTROL_REQUEST_HEADERS, "content-type, x-employer-key"))
            .andExpect(status().isForbidden())
            .andExpect(header().doesNotExist(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN));
    }

    @Test
    void requestWithNoOriginHeaderStillWorks() throws Exception {
        mockMvc.perform(get("/api/ready"))
            .andExpect(status().isOk())
            .andExpect(header().doesNotExist(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN));
    }

    @Test
    void constructorTrimsIgnoresEmptyAndRejectsWildcardOrEmptyList() {
        CorsConfig trimmed = new CorsConfig("  http://localhost:3000 , , https://skillpath-v.vercel.app  ");
        assertThat(trimmed.getAllowedOrigins()).containsExactly("http://localhost:3000", "https://skillpath-v.vercel.app");

        assertThatThrownBy(() -> new CorsConfig("*"))
            .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new CorsConfig("http://localhost:3000, *"))
            .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new CorsConfig(" ,  , "))
            .isInstanceOf(IllegalArgumentException.class);
    }
}
