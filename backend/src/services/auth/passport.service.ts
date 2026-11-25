import passport from 'passport';
import { Strategy as JwtStrategy, ExtractJwt } from 'passport-jwt';
import { env } from '@/config/env.js';
import { AuthRepository } from '@/repositories/auth';
import type { AccessClaims } from '@/interfaces/auth';

export const configurePassport = (): typeof passport => {
  passport.use(
    'jwt',
    new JwtStrategy(
      {
        jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
        secretOrKey: env.JWT_ACCESS_SECRET,
        algorithms: ['HS256'],
        passReqToCallback: false,
      },

      async (claims: AccessClaims, done) => {
        try {
          const user = await AuthRepository.findUserById(claims.sub);
          if (!user?.isActive || user.deletedAt) return done(null, false);
          const session = await AuthRepository.findSession(claims.sid, claims.sub);
          if (!session || session.revokedAt || session.expiresAt <= new Date())
            return done(null, false);
          const roles = user.roles.map((r) => r.role.name);
          const permissions = [
            ...new Set(
              user.roles.flatMap((r) => r.role.permissions.map((p) => p.permission.key)),
            ),
          ];

          return done(null, {
            id: user.id,
            email: user.email,
            sessionId: claims.sid,
            roles,
            permissions,
          });
        } catch (error) {
          return done(error, false);
        }
      },
    ),
  );

  return passport;
};
