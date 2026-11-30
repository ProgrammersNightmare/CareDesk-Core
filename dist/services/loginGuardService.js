export class LoginGuardService {
    attempts = new Map();
    maxFailures;
    windowMs;
    lockoutMs;
    constructor(options) {
        this.maxFailures = options?.maxFailures ?? 5;
        this.windowMs = (options?.windowMinutes ?? 10) * 60 * 1000;
        this.lockoutMs = (options?.lockoutMinutes ?? 15) * 60 * 1000;
    }
    makeKey(scope, ip, identifier) {
        const cleanIp = (ip || "unknown").trim();
        const cleanId = (identifier || "").trim().toLowerCase();
        return cleanId ? `${scope}:${cleanIp}:${cleanId}` : `${scope}:${cleanIp}`;
    }
    check(scope, ip, identifier, nowMs = Date.now()) {
        const key = this.makeKey(scope, ip, identifier);
        const entry = this.attempts.get(key);
        if (!entry) {
            return {
                allowed: true,
                retryAfterSeconds: 0,
                remainingAttempts: this.maxFailures,
            };
        }
        if (entry.lockUntilMs > nowMs) {
            return {
                allowed: false,
                retryAfterSeconds: Math.max(1, Math.ceil((entry.lockUntilMs - nowMs) / 1000)),
                remainingAttempts: 0,
            };
        }
        if (nowMs - entry.windowStartMs > this.windowMs) {
            this.attempts.delete(key);
            return {
                allowed: true,
                retryAfterSeconds: 0,
                remainingAttempts: this.maxFailures,
            };
        }
        return {
            allowed: true,
            retryAfterSeconds: 0,
            remainingAttempts: Math.max(0, this.maxFailures - entry.failures),
        };
    }
    recordFailure(scope, ip, identifier, nowMs = Date.now()) {
        const key = this.makeKey(scope, ip, identifier);
        let entry = this.attempts.get(key);
        if (!entry || entry.lockUntilMs <= nowMs && nowMs - entry.windowStartMs > this.windowMs) {
            entry = {
                failures: 0,
                lockUntilMs: 0,
                windowStartMs: nowMs,
            };
        }
        entry.failures += 1;
        if (entry.failures >= this.maxFailures) {
            entry.lockUntilMs = nowMs + this.lockoutMs;
            this.attempts.set(key, entry);
            return {
                allowed: false,
                retryAfterSeconds: Math.ceil(this.lockoutMs / 1000),
                remainingAttempts: 0,
            };
        }
        this.attempts.set(key, entry);
        return {
            allowed: true,
            retryAfterSeconds: 0,
            remainingAttempts: Math.max(0, this.maxFailures - entry.failures),
        };
    }
    recordSuccess(scope, ip, identifier) {
        this.attempts.delete(this.makeKey(scope, ip, identifier));
    }
}
//# sourceMappingURL=loginGuardService.js.map