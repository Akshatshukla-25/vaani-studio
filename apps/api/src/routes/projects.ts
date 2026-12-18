import { Router } from "express";
import {
  CreateCastRequestSchema,
  CreateProjectRequestSchema,
  UpdateCastRequestSchema,
  UpdateProjectRequestSchema,
} from "@vaani/contracts";
import type { Prisma, PrismaClient } from "@vaani/database";
import { HttpError, asyncHandler } from "../errors.js";
import { toCastDto, toProjectDto } from "../lib/mappers.js";

async function resolveOptionalVoiceId(
  prisma: PrismaClient,
  rawIdOrSlug: string | undefined,
): Promise<string | undefined> {
  if (!rawIdOrSlug) return undefined;
  const voice = await prisma.voice.findFirst({
    where: { OR: [{ id: rawIdOrSlug }, { slug: rawIdOrSlug }], isActive: true },
  });
  if (!voice) {
    throw new HttpError(
      400,
      "VOICE_NOT_FOUND",
      `Default voice '${rawIdOrSlug}' was not found or is inactive`,
    );
  }
  return voice.id;
}

async function resolveOptionalModelId(
  prisma: PrismaClient,
  rawIdOrSlug: string | undefined,
): Promise<string | undefined> {
  if (!rawIdOrSlug) return undefined;
  const model = await prisma.modelVersion.findFirst({
    where: {
      OR: [{ id: rawIdOrSlug }, { slug: rawIdOrSlug }],
      status: "DEPLOYED",
    },
  });
  if (!model) {
    throw new HttpError(
      400,
      "MODEL_NOT_FOUND",
      `Default model '${rawIdOrSlug}' was not found or is not deployed`,
    );
  }
  return model.id;
}

export function createProjectsRouter(deps: { prisma: PrismaClient }): Router {
  const router = Router();
  const { prisma } = deps;

  router.get(
    "/api/projects",
    asyncHandler(async (req, res) => {
      const auth = req.auth!;
      const projects = await prisma.project.findMany({
        where: { ownerId: auth.user.id },
        orderBy: { updatedAt: "desc" },
      });
      res.json({
        projects: projects.map(toProjectDto),
        total: projects.length,
      });
    }),
  );

  router.post(
    "/api/projects",
    asyncHandler(async (req, res) => {
      const auth = req.auth!;
      const input = CreateProjectRequestSchema.parse(req.body ?? {});
      const [defaultVoiceId, defaultModelVersionId] = await Promise.all([
        resolveOptionalVoiceId(prisma, input.defaultVoiceId),
        resolveOptionalModelId(prisma, input.defaultModelVersionId),
      ]);

      const project = await prisma.project.create({
        data: {
          ownerId: auth.user.id,
          name: input.name,
          description: input.description ?? null,
          scriptText: input.scriptText,
          defaultVoiceId: defaultVoiceId ?? null,
          defaultModelVersionId: defaultModelVersionId ?? null,
          castConfig: (input.castConfig ?? {}) as Prisma.InputJsonValue,
        },
      });

      res.status(201).json(toProjectDto(project));
    }),
  );

  router.get(
    "/api/projects/:id",
    asyncHandler(async (req, res) => {
      const auth = req.auth!;
      const id = String(req.params.id ?? "");
      const project = await prisma.project.findFirst({
        where: { id, ownerId: auth.user.id },
      });
      if (!project) {
        throw new HttpError(404, "PROJECT_NOT_FOUND", "Project not found");
      }
      res.json(toProjectDto(project));
    }),
  );

  router.patch(
    "/api/projects/:id",
    asyncHandler(async (req, res) => {
      const auth = req.auth!;
      const id = String(req.params.id ?? "");
      const existing = await prisma.project.findFirst({
        where: { id, ownerId: auth.user.id },
      });
      if (!existing) {
        throw new HttpError(404, "PROJECT_NOT_FOUND", "Project not found");
      }

      const input = UpdateProjectRequestSchema.parse(req.body ?? {});
      const [defaultVoiceId, defaultModelVersionId] = await Promise.all([
        resolveOptionalVoiceId(prisma, input.defaultVoiceId),
        resolveOptionalModelId(prisma, input.defaultModelVersionId),
      ]);

      const updated = await prisma.project.update({
        where: { id: existing.id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.description !== undefined
            ? { description: input.description }
            : {}),
          ...(input.scriptText !== undefined
            ? { scriptText: input.scriptText }
            : {}),
          ...(defaultVoiceId !== undefined ? { defaultVoiceId } : {}),
          ...(defaultModelVersionId !== undefined
            ? { defaultModelVersionId }
            : {}),
          ...(input.castConfig !== undefined
            ? { castConfig: input.castConfig as Prisma.InputJsonValue }
            : {}),
        },
      });

      res.json(toProjectDto(updated));
    }),
  );

  router.delete(
    "/api/projects/:id",
    asyncHandler(async (req, res) => {
      const auth = req.auth!;
      const id = String(req.params.id ?? "");
      const existing = await prisma.project.findFirst({
        where: { id, ownerId: auth.user.id },
      });
      if (!existing) {
        throw new HttpError(404, "PROJECT_NOT_FOUND", "Project not found");
      }
      await prisma.project.delete({ where: { id: existing.id } });
      res.json({ deleted: true, id: existing.id });
    }),
  );

  router.get(
    "/api/projects/:id/casts",
    asyncHandler(async (req, res) => {
      const auth = req.auth!;
      const projectId = String(req.params.id ?? "");
      const project = await prisma.project.findFirst({
        where: { id: projectId, ownerId: auth.user.id },
      });
      if (!project) {
        throw new HttpError(404, "PROJECT_NOT_FOUND", "Project not found");
      }

      const casts = await prisma.cast.findMany({
        where: { projectId: project.id },
        orderBy: { createdAt: "asc" },
      });
      res.json({ casts: casts.map(toCastDto) });
    }),
  );

  router.post(
    "/api/projects/:id/casts",
    asyncHandler(async (req, res) => {
      const auth = req.auth!;
      const projectId = String(req.params.id ?? "");
      const project = await prisma.project.findFirst({
        where: { id: projectId, ownerId: auth.user.id },
      });
      if (!project) {
        throw new HttpError(404, "PROJECT_NOT_FOUND", "Project not found");
      }

      const body =
        req.body && typeof req.body === "object"
          ? { ...(req.body as Record<string, unknown>), projectId: project.id }
          : { projectId: project.id };

      const input = CreateCastRequestSchema.parse(body);
      const cast = await prisma.cast.create({
        data: {
          projectId: project.id,
          name: input.name,
          narratorConfig: input.narratorConfig as Prisma.InputJsonValue,
          characters: input.characters as Prisma.InputJsonValue,
        },
      });

      res.status(201).json(toCastDto(cast));
    }),
  );

  router.patch(
    "/api/casts/:id",
    asyncHandler(async (req, res) => {
      const auth = req.auth!;
      const castId = String(req.params.id ?? "");
      const existing = await prisma.cast.findUnique({
        where: { id: castId },
        include: { project: true },
      });
      if (!existing || existing.project.ownerId !== auth.user.id) {
        throw new HttpError(404, "CAST_NOT_FOUND", "Cast not found");
      }

      const input = UpdateCastRequestSchema.parse(req.body ?? {});
      const updated = await prisma.cast.update({
        where: { id: existing.id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.narratorConfig !== undefined
            ? {
                narratorConfig:
                  input.narratorConfig as Prisma.InputJsonValue,
              }
            : {}),
          ...(input.characters !== undefined
            ? { characters: input.characters as Prisma.InputJsonValue }
            : {}),
        },
      });

      res.json(toCastDto(updated));
    }),
  );

  router.delete(
    "/api/casts/:id",
    asyncHandler(async (req, res) => {
      const auth = req.auth!;
      const castId = String(req.params.id ?? "");
      const existing = await prisma.cast.findUnique({
        where: { id: castId },
        include: { project: true },
      });
      if (!existing || existing.project.ownerId !== auth.user.id) {
        throw new HttpError(404, "CAST_NOT_FOUND", "Cast not found");
      }

      await prisma.cast.delete({ where: { id: existing.id } });
      res.json({ deleted: true, id: existing.id });
    }),
  );

  return router;
}
