import { Router } from "express";
import { z } from "zod";
import {
  EngineTypeSchema,
  ListModelsQuerySchema,
  ListVoicesQuerySchema,
  VoiceGenderSchema,
} from "@vaani/contracts";
import type { Prisma, PrismaClient } from "@vaani/database";
import { asyncHandler } from "../errors.js";
import { toModelDto, toVoiceDto } from "../lib/mappers.js";

const ExtendedModelsQuerySchema = ListModelsQuerySchema.extend({
  language: z.string().trim().min(2).max(16).optional(),
});

const ExtendedVoicesQuerySchema = ListVoicesQuerySchema.extend({
  gender: VoiceGenderSchema.optional(),
  featured: z.coerce.boolean().optional(),
  q: z.string().max(100).optional(),
  engine: EngineTypeSchema.optional(),
});

export function createCatalogRouter(deps: { prisma: PrismaClient }): Router {
  const router = Router();
  const { prisma } = deps;

  router.get(
    "/api/models",
    asyncHandler(async (req, res) => {
      const query = ExtendedModelsQuerySchema.parse(req.query);
      const isAdmin = req.auth?.user.role === "ADMIN";

      const where: Prisma.ModelVersionWhereInput = {};
      if (query.engineType) {
        where.engineType = query.engineType;
      }
      if (query.language) {
        where.supportedLanguages = { has: query.language.toLowerCase() };
      }

      if (isAdmin && query.includeAll) {
        if (query.status) {
          where.status = query.status;
        }
      } else {
        // Non-admin catalog strictly exposes DEPLOYED models only
        where.status = "DEPLOYED";
      }

      const models = await prisma.modelVersion.findMany({
        where,
        orderBy: [{ engineType: "asc" }, { createdAt: "asc" }],
      });

      const supportedLanguages = Array.from(
        new Set(models.flatMap((m) => m.supportedLanguages)),
      );

      res.json({
        models: models.map(toModelDto),
        supportedLanguages,
      });
    }),
  );

  router.get(
    "/api/voices",
    asyncHandler(async (req, res) => {
      const query = ExtendedVoicesQuerySchema.parse(req.query);

      const where: Prisma.VoiceWhereInput = {
        isActive: true,
      };
      if (query.engine) {
        where.engine = query.engine;
      }
      if (query.language) {
        where.language = query.language.toLowerCase();
      }
      if (query.gender) {
        where.gender = query.gender;
      }
      const featuredFlag = query.featured ?? query.featuredOnly;
      if (featuredFlag !== undefined) {
        where.isFeatured = featuredFlag;
      }

      const searchTerm = (query.search ?? query.q ?? "").trim();
      if (searchTerm) {
        where.OR = [
          { slug: { contains: searchTerm, mode: "insensitive" } },
          { name: { contains: searchTerm, mode: "insensitive" } },
          { displayName: { contains: searchTerm, mode: "insensitive" } },
          { style: { contains: searchTerm, mode: "insensitive" } },
          { language: { contains: searchTerm, mode: "insensitive" } },
        ];
      }

      const voices = await prisma.voice.findMany({
        where,
        orderBy: [
          { isFeatured: "desc" },
          { engine: "asc" },
          { language: "asc" },
          { slug: "asc" },
        ],
      });

      res.json({
        voices: voices.map(toVoiceDto),
        total: voices.length,
      });
    }),
  );

  return router;
}
