import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { createHash } from 'crypto';
import type { Config } from './config';
import type { KeyRole } from './commands/key';

export type OidcConfig = NonNullable<Config['oidc']>;

export function createIdentityVerifier(
  config: OidcConfig,
  resolver?: JWTVerifyGetKey,
) {
  for (const value of [config.issuer, config.jwksUri]) {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.hash) {
      throw new Error(
        'OIDC issuer and JWKS URLs must use HTTPS without credentials or fragments',
      );
    }
  }
  const keys =
    resolver ??
    createRemoteJWKSet(new URL(config.jwksUri), {
      timeoutDuration: 5000,
      cooldownDuration: 30000,
      cacheMaxAge: 600000,
    });
  return async (
    token: string,
  ): Promise<{
    ok: boolean;
    keyId?: string;
    role?: KeyRole;
    message?: string;
  }> => {
    try {
      const { payload } = await jwtVerify(token, keys, {
        issuer: config.issuer,
        audience: config.audience,
        algorithms: ['RS256', 'ES256'],
        requiredClaims: ['exp', 'iat', 'sub'],
        maxTokenAge: '1h',
        clockTolerance: 5,
      });
      if (
        payload[config.tenantClaim] !== config.tenantId ||
        !payload.sub ||
        !Object.hasOwn(config.subjects, payload.sub)
      )
        throw new Error('Unassigned identity');
      const role = config.subjects[payload.sub];
      const keyId =
        'oidc:' +
        createHash('sha256')
          .update(`${config.issuer}\n${config.tenantId}\n${payload.sub}`)
          .digest('hex');
      return { ok: true, keyId, role };
    } catch {
      return { ok: false, message: 'Invalid or unassigned identity token' };
    }
  };
}
