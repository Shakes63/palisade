import { Injectable } from "@nestjs/common";
import { ThrottlerGuard } from "@nestjs/throttler";
import { clientIp } from "./client-ip";

/**
 * Per-client throttle for the credential endpoints. Browser traffic reaches
 * the API through the Next server's rewrite proxy, so req.ip would collapse
 * every user into one bucket — key on the client IP instead.
 */
@Injectable()
export class AuthThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, any>): Promise<string> {
    return clientIp(req) ?? "unknown";
  }
}
