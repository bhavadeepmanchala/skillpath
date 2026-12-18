package com.skillpath.backend.service;

import com.skillpath.backend.exception.RateLimitExceededException;
import com.skillpath.backend.exception.ServiceUnavailableException;
import com.skillpath.backend.exception.UnauthorizedException;
import jakarta.servlet.http.HttpServletRequest;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Service;

@Service
public class ValidationAccessService {

    public static final String EMPLOYER_KEY_HEADER = "X-Employer-Key";
    static final long WINDOW_MILLIS = 60_000L;
    static final int DEFAULT_MAX_PER_CLIENT_PER_MINUTE = 5;
    static final int DEFAULT_MAX_GLOBAL_PER_MINUTE = 30;
    public static final int MAX_TRACKED_CLIENTS = 1024;
    private static final int MAX_CLIENT_KEY_LENGTH = 128;

    private final Environment environment;
    private final String explicitApiKey;
    private final int maxPerClientPerMinute;
    private final int maxGlobalPerMinute;
    private final Clock clock;

    private final Object lock = new Object();
    private final Deque<Long> globalTimestamps = new ArrayDeque<>();
    private final LinkedHashMap<String, Deque<Long>> clientWindows = new LinkedHashMap<>(64, 0.75f, true);

    @Autowired
    public ValidationAccessService(Environment environment) {
        this.environment = environment;
        this.explicitApiKey = null;
        this.maxPerClientPerMinute = DEFAULT_MAX_PER_CLIENT_PER_MINUTE;
        this.maxGlobalPerMinute = DEFAULT_MAX_GLOBAL_PER_MINUTE;
        this.clock = Clock.systemUTC();
    }

    public ValidationAccessService(
        String explicitApiKey,
        int maxPerClientPerMinute,
        int maxGlobalPerMinute,
        Clock clock
    ) {
        this.environment = null;
        this.explicitApiKey = explicitApiKey;
        this.maxPerClientPerMinute = maxPerClientPerMinute;
        this.maxGlobalPerMinute = maxGlobalPerMinute;
        this.clock = clock;
    }

    public void authorizeAndTrackPost(HttpServletRequest request) {
        String clientId = extractClientId(request);
        checkRateLimit(clientId);
        checkApiKey(request);
    }

    private void checkRateLimit(String clientId) {
        synchronized (lock) {
            long now = clock.millis();
            long cutoff = now - WINDOW_MILLIS;

            pruneExpired(globalTimestamps, cutoff);
            if (globalTimestamps.size() >= maxGlobalPerMinute) {
                long retryAfter = computeRetryAfterSeconds(globalTimestamps.peekFirst(), now);
                throw new RateLimitExceededException(
                    "Too many validation submissions overall. Please try again in " + retryAfter + " seconds.",
                    retryAfter
                );
            }

            Deque<Long> clientDeque = clientWindows.get(clientId);
            if (clientDeque != null) {
                pruneExpired(clientDeque, cutoff);
                if (clientDeque.size() >= maxPerClientPerMinute) {
                    long retryAfter = computeRetryAfterSeconds(clientDeque.peekFirst(), now);
                    throw new RateLimitExceededException(
                        "Too many validation submissions from this client. Please try again in " + retryAfter + " seconds.",
                        retryAfter
                    );
                }
            } else {
                evictIfAtCapacity(cutoff);
                clientDeque = new ArrayDeque<>();
                clientWindows.put(clientId, clientDeque);
            }

            globalTimestamps.addLast(now);
            clientDeque.addLast(now);
        }
    }

    private void checkApiKey(HttpServletRequest request) {
        String expectedKey = resolveConfiguredApiKey();
        if (expectedKey == null || expectedKey.isBlank()) {
            throw new ServiceUnavailableException(
                "Validation submissions are currently disabled because VALIDATION_API_KEY is not configured."
            );
        }

        String providedKey = (request != null) ? request.getHeader(EMPLOYER_KEY_HEADER) : null;
        if (providedKey == null || providedKey.isEmpty() || !constantTimeEquals(providedKey, expectedKey)) {
            throw new UnauthorizedException("Invalid or missing employer validation key.");
        }
    }

    private String resolveConfiguredApiKey() {
        if (explicitApiKey != null) {
            return explicitApiKey;
        }
        return (environment != null) ? environment.getProperty("VALIDATION_API_KEY") : null;
    }

    static String extractClientId(HttpServletRequest request) {
        if (request == null) {
            return "unknown";
        }
        String xff = request.getHeader("X-Forwarded-For");
        if (xff != null && !xff.isBlank()) {
            String first = xff.split(",")[0].trim();
            if (!first.isEmpty()) {
                return first.length() > MAX_CLIENT_KEY_LENGTH
                    ? first.substring(0, MAX_CLIENT_KEY_LENGTH)
                    : first;
            }
        }
        String remoteAddr = request.getRemoteAddr();
        if (remoteAddr != null && !remoteAddr.isBlank()) {
            return remoteAddr.length() > MAX_CLIENT_KEY_LENGTH
                ? remoteAddr.substring(0, MAX_CLIENT_KEY_LENGTH)
                : remoteAddr;
        }
        return "unknown";
    }

    static boolean constantTimeEquals(String a, String b) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hashA = digest.digest(a.getBytes(StandardCharsets.UTF_8));
            byte[] hashB = digest.digest(b.getBytes(StandardCharsets.UTF_8));
            return MessageDigest.isEqual(hashA, hashB);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    private static void pruneExpired(Deque<Long> deque, long cutoff) {
        while (!deque.isEmpty() && deque.peekFirst() <= cutoff) {
            deque.removeFirst();
        }
    }

    private static long computeRetryAfterSeconds(Long oldestTimestamp, long now) {
        if (oldestTimestamp == null) {
            return 1L;
        }
        long remainingMillis = (oldestTimestamp + WINDOW_MILLIS) - now;
        if (remainingMillis <= 0L) {
            return 1L;
        }
        return (remainingMillis + 999L) / 1000L;
    }

    private void evictIfAtCapacity(long cutoff) {
        if (clientWindows.size() < MAX_TRACKED_CLIENTS) {
            return;
        }
        Iterator<Map.Entry<String, Deque<Long>>> it = clientWindows.entrySet().iterator();
        while (it.hasNext()) {
            Map.Entry<String, Deque<Long>> entry = it.next();
            Deque<Long> deque = entry.getValue();
            pruneExpired(deque, cutoff);
            if (deque.isEmpty()) {
                it.remove();
            }
        }
        if (clientWindows.size() >= MAX_TRACKED_CLIENTS) {
            Iterator<Map.Entry<String, Deque<Long>>> lruIt = clientWindows.entrySet().iterator();
            if (lruIt.hasNext()) {
                lruIt.next();
                lruIt.remove();
            }
        }
    }

    public int getTrackedClientCount() {
        synchronized (lock) {
            return clientWindows.size();
        }
    }
}
