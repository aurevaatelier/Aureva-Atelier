import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import type { Env } from '../config/env';

export interface JwtPayload {
  sub: string;
  email: string;
  type: 'user' | 'admin';
  /** Admin tokens only: a completed two-factor login. */
  mfa?: boolean;
  /** Admin tokens only: the session (refresh-token family) the token belongs to. */
  sid?: string;
  /** Admin tokens only: when the password + second factor were last entered (epoch seconds). */
  authAt?: number;
  iat?: number;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(config: ConfigService<Env, true>) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      // Pinned: tokens are only ever issued with HS256, so nothing else is accepted.
      algorithms: ['HS256'],
      secretOrKey: config.get('JWT_ACCESS_SECRET', { infer: true }),
    });
  }

  validate(payload: JwtPayload): JwtPayload {
    return payload;
  }
}
