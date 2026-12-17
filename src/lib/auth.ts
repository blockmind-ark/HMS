import { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import * as bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { Role } from "@prisma/client";
import { assertLoginAllowed, recordLoginFailure, clearLoginFailures } from "@/lib/security/login-rate-limit";
import { verifyBiometricLoginToken } from "@/lib/biometrics/auth-token";
import { makeSessionProof, validateSessionProof } from "@/lib/security/session-revocation";

export const authOptions: NextAuthOptions = {
  session: {
    strategy: "jwt",
    maxAge: 12 * 60 * 60, // 12 hours; reviewed before public deployment
  },
  pages: {
    signIn: "/login",
  },
  providers: [
    CredentialsProvider({
      name: "HMS Credentials",
      credentials: {
        email: { label: "Email", type: "email", placeholder: "user@hms.local" },
        password: { label: "Password", type: "password" },
        biometricLoginToken: { label: "Biometric Login Token", type: "text" },
      },
      async authorize(credentials) {
        // 1. Biometric Token Authentication
        if (credentials?.biometricLoginToken) {
          if (process.env.NODE_ENV === "production" && process.env.BIOMETRIC_ENABLED !== "true") {
            throw new Error("Biometric authentication is disabled");
          }
          const verification = verifyBiometricLoginToken(credentials.biometricLoginToken);
          if (verification.valid && verification.userId) {
            const user = await prisma.user.findUnique({
              where: { id: verification.userId },
            });
            if (user) {
              return {
                id: user.id,
                name: user.name,
                email: user.email,
                role: user.role,
              };
            }
          }
          throw new Error("Invalid or expired biometric login session. Please scan your thumb again.");
        }

        // 2. Standard Email and Password Authentication
        if (!credentials?.email || !credentials?.password) {
          throw new Error("Please enter both email and password");
        }

        const normalizedEmail = credentials.email.trim().toLowerCase();
        const user = await prisma.user.findUnique({
          where: { email: normalizedEmail },
        });

        if (!user) {
          throw new Error("Invalid email or password");
        }

        await assertLoginAllowed(user.id);
        const isPasswordValid = await bcrypt.compare(
          credentials.password,
          user.password
        );

        if (!isPasswordValid) {
          await recordLoginFailure(user.id);
          throw new Error("Invalid email or password");
        }
        await clearLoginFailures(user.id);

        return {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
        };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        const current = await prisma.user.findUnique({ where: { id: user.id } });
        if (!current) return { ...token, id: undefined, role: undefined, sessionProof: undefined, revoked: true };
        token.id = current.id;
        token.role = current.role;
        token.sessionProof = makeSessionProof(current);
        token.revoked = false;
        return token;
      }
      // Called for every server-side session retrieval. Fail closed if reset/deleted/role changed.
      const current = await validateSessionProof(token.id, token.sessionProof);
      if (!current) return { ...token, id: undefined, role: undefined, sessionProof: undefined, revoked: true };
      token.role = current.role as Role;
      token.revoked = false;
      return token;
    },
    async session({ session, token }) {
      if (token.revoked || !token.id || !token.sessionProof) {
        return null as unknown as typeof session;
      }
      if (session.user) {
        session.user.id = token.id;
        session.user.role = token.role as Role;
      }
      return session;
    },
  },
  secret: process.env.NEXTAUTH_SECRET,
};

