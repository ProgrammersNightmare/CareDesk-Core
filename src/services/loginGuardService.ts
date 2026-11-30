export interface GuardStatus {
    allowed: boolean;
    retryAfterSeconds: number;
    remainingAttempts: number;
}

interface AttemptEntry {
    failures: number;
    lockUntilMs: number;
    windowStartMs: number;
}

export class LoginGuardService {
    private readonly attempts = new Map<string, AttemptEntry>();
    private readonly maxFailures: number;
    private readonly windowMs: number;
    private readonly lockoutMs: number;

    constructor(options?: {
        maxFailures?: number;
        windowMinutes?: number;
        lockoutMinutes?: number;
    }) {
        this.maxFailures = options?.maxFailures ?? 5;
        this.windowMs = (options?.windowMinutes ?? 10) * 60 * 1000;
        this.lockoutMs = (options?.lockoutMinutes ?? 15) * 60 * 1000;
    }

    private makeKey(scope: "staff" | "patient", ip: string, identifier?: string): string {
        const cleanIp = (ip || "unknown").trim();
        const cleanId = (identifier || "").trim().toLowerCase();
        return cleanId ? `${scope}:${cleanIp}:${cleanId}` : `${scope}:${cleanIp}`;
    }

    check(scope: "staff" | "patient", ip: string, identifier?: string, nowMs = Date.now()): GuardStatus {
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

    recordFailure(
        scope: "staff" | "patient",
        ip: string,
        identifier?: string,
        nowMs = Date.now()
    ): GuardStatus {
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

    recordSuccess(scope: "staff" | "patient", ip: string, identifier?: string): void {
        this.attempts.delete(this.makeKey(scope, ip, identifier));
    }
}