import { usageSourceInputSchema } from "../../provider-usage-limits";
import { z } from "zod";
import { conversationHistoryRequestSchema } from "../../conversation-history";
import {
  conversationGroupIdSchema,
  conversationGroupNameSchema,
  conversationGroupRosterSchema,
  conversationGroupSchema,
} from "../../conversation-group-schemas";
import { CONVERSATION_GROUP_MEMBERS_MAX } from "../../conversation-groups";
import {
  groupContextDraftSchema,
  groupContextReadSchema,
  groupContextSaveSchema,
} from "../../conversation-group-context-schemas";
import {
  conversationSelectionChangePayloadSchema,
  conversationSelectionRestorePayloadSchema,
} from "../../conversation-selection";
import { backgroundTaskCursorSchema } from "../../background-tasks";
import { archivedConversationsRequestSchema } from "../../archived-conversations";
import { ATTACHMENT_STORAGE_GIB_OPTIONS } from "../../attachment-storage";
import { assistantCitationSchema, messageSearchContinuationSchema, messageSearchQuerySchema, messageSearchTargetSchema } from "../../message-search-schema";
import { APP_SHORTCUT_KEYS } from "../../keybindings";
import { PREFERRED_EDITOR_VALUES } from "../../editor-ids";
import { QUOTA_WARNING_THRESHOLDS } from "../../quota-warnings";
import {
  AUTO_COMPACT_TOKENS_MAX,
  AUTO_COMPACT_TOKENS_MIN,
  COMPACT_ON_RETURN_SETTINGS,
} from "../../compact-on-return";
import { isReleaseRepositoryUrl, RELEASE_REPOSITORY_URL_MAX_LENGTH } from "../../release-repository";
import {
  WORKING_INDICATOR_COLORS,
  WORKING_INDICATOR_SPEEDS,
  WORKING_INDICATOR_STYLES,
} from "../../working-indicator";
import {
  COMPLETION_SOUND_LONG_RUN_MAX_SECONDS,
  COMPLETION_SOUND_LONG_RUN_MIN_SECONDS,
  isBuiltInCompletionSound,
  isCompletionSoundFile,
  isCompletionSoundLibrary,
} from "../../completion-sound";
import { RUNTIME_DETAIL_SUBSCRIPTION_OWNERS } from "../../runtime-detail-subscriptions";
import { DUO_PENDING_MAX_PAGES } from "../duo";

import {
  modelBackendProfileIdSchema,
  modelSelectionSchema,
} from "../../model-routing";
import {
  modelBackendCredentialRevisionSchema,
  modelBackendDefaultInputSchema,
  modelBackendProfileDiscoverModelsSchema,
  modelBackendProfileDraftSchema,
  modelBackendProfileProbeSchema,
  modelBackendProfileUpdateSchema,
} from "../../backend-profile-settings";
import { PROVIDER_AUTH_METHODS, providerSupportsAuthMethod } from "../../provider";
import {
  providerMaintenanceOperationIdSchema,
  providerMaintenanceProviderIdSchema,
} from "../../provider-maintenance-schemas";
import {
  accessModeSchema,
  interactionModeSchema,
  providerIdSchema,
  requestBase,
} from "./common";
import {
  conversationCreateCommandSchema,
  conversationCreatePayloadSchema,
} from "./conversation-create";
import { COLOR_THEME_IDS } from "../app";
import { projectAppearancePatchSchema, projectPreferencesSchema } from "../../project-preferences";
import {
  MAX_CONVERSATION_CONTEXT_MESSAGES,
  MAX_CONVERSATION_CONTEXT_NOTE_BYTES,
} from "../../conversation-context";
import { ERP_BUILD_POLICIES } from "../../erp-build-policy-contract";

const duoSideSchema = conversationCreatePayloadSchema.extend({
  activate: z.literal(false).optional(),
}).strict();

const duoComparisonSchema = conversationCreatePayloadSchema.omit({
  branch: true,
  useWorktree: true,
  worktreePath: true,
}).extend({
  activate: z.literal(false).optional(),
}).strict();

const conversationContextSourceFields = {
  sourceConversationId: z.string().uuid(),
  targetConversationId: z.string().uuid(),
};
const conversationContextSelectionFields = {
  ...conversationContextSourceFields,
  sourceMessageIds: z.array(z.string().uuid())
    .min(1)
    .max(MAX_CONVERSATION_CONTEXT_MESSAGES)
    .refine((ids) => new Set(ids).size === ids.length)
    .optional(),
  note: z.string().trim().min(1).max(MAX_CONVERSATION_CONTEXT_NOTE_BYTES)
    .refine(
      (value) => new TextEncoder().encode(value).byteLength
        <= MAX_CONVERSATION_CONTEXT_NOTE_BYTES,
      "Context note exceeds its UTF-8 byte limit.",
    )
    .optional(),
  acknowledgedWorkspaceDifference: z.boolean(),
};

export const appCommandSchemas = [
  z.strictObject({ ...requestBase, type: z.literal("usage.limits.get"), payload: z.strictObject({ refresh: z.boolean(), force: z.boolean().optional(), background: z.boolean().optional() }) }),
  z.strictObject({ ...requestBase, type: z.literal("usage.source.save"), payload: usageSourceInputSchema }),
  z.strictObject({ ...requestBase, type: z.literal("usage.source.remove"), payload: z.strictObject({ id: z.string().uuid() }) }),
  z.strictObject({ ...requestBase, type: z.literal("usage.reset.prepare"), payload: z.strictObject({ accountId: z.string().min(1).max(256) }) }),
  z.strictObject({ ...requestBase, type: z.literal("usage.reset.confirm"), payload: z.strictObject({ confirmationId: z.string().uuid(), confirmed: z.literal(true) }) }),
  z.strictObject({ ...requestBase, type: z.literal("conversation.messages.search"), payload: z.strictObject({ query: messageSearchQuerySchema, continuation: messageSearchContinuationSchema.optional() }) }),
  z.strictObject({ ...requestBase, type: z.literal("conversation.messages.search.cancel"), payload: z.strictObject({ searchRequestId: z.string().uuid() }) }),
  z.strictObject({ ...requestBase, type: z.literal("conversation.message.reveal"), payload: messageSearchTargetSchema.extend({ focusDetached: z.boolean().optional(), citation: assistantCitationSchema.optional() }) }),
  z.strictObject({
    ...requestBase,
    type: z.literal("daily.work.get"),
    payload: z.strictObject({
      date: z.iso.date(),
      fromInclusive: z.iso.datetime({ offset: true }),
      toExclusive: z.iso.datetime({ offset: true }),
      timeZone: z.string().trim().min(1).max(100),
    }),
  }),
  z.object({
    ...requestBase,
    type: z.literal("usage.dashboard.get"),
    payload: z.object({
      days: z.union([z.literal(7), z.literal(30), z.literal(90)]),
      fromInclusive: z.string().datetime({ offset: true }),
      toExclusive: z.string().datetime({ offset: true }),
      endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
      timeZone: z.string().trim().min(1).max(100),
    }).strict(),
  }).strict(),
  z
    .object({
      ...requestBase,
      type: z.literal("provider.refresh"),
      payload: z.object({
        providerId: providerIdSchema.optional(),
        scope: z.literal("usage").optional(),
      }).strict(),
    })
    .strict(),
  z
    .object({
      ...requestBase,
      type: z.literal("provider.auth.start"),
      payload: z.object({
        providerId: providerIdSchema,
        cols: z.number().int().min(40).max(240),
        rows: z.number().int().min(10).max(80),
        method: z.enum(PROVIDER_AUTH_METHODS).optional(),
      }).strict().refine(
        (payload) => payload.method === undefined
          || providerSupportsAuthMethod(payload.providerId, payload.method),
        { path: ["method"], message: "Console sign-in is available only for Claude." },
      ),
    })
    .strict(),
  z
    .object({
      ...requestBase,
      type: z.literal("provider.maintenance.refresh"),
      payload: z.object({
        providerId: providerMaintenanceProviderIdSchema.optional(),
        force: z.boolean().optional(),
      }).strict(),
    })
    .strict(),
  z
    .object({
      ...requestBase,
      type: z.literal("provider.maintenance.update"),
      payload: z.object({
        providerId: providerMaintenanceProviderIdSchema,
      }).strict(),
    })
    .strict(),
  z
    .object({
      ...requestBase,
      type: z.literal("provider.maintenance.cancel"),
      payload: z.object({
        operationId: providerMaintenanceOperationIdSchema,
      }).strict(),
    })
    .strict(),
  z
    .object({
      ...requestBase,
      type: z.literal("project.ensure-scratch"),
      payload: z.object({}).strict(),
    })
    .strict(),
  z
    .object({
      ...requestBase,
      type: z.literal("project.create"),
      payload: z.object({
        name: z.string().trim().min(1).max(80),
        path: z.string().min(1).max(4096),
        clone: z.object({
          url: z.string().min(1).max(2048),
          directoryName: z.string().min(1).max(80),
        }).strict().optional(),
      }).strict(),
    })
    .strict(),
  z
    .object({
      ...requestBase,
      type: z.literal("project.select"),
      payload: z.object({ projectId: z.string().uuid() }).strict(),
    })
    .strict(),
  z
    .object({
      ...requestBase,
      type: z.literal("project.remove"),
      payload: z.object({ projectId: z.string().uuid() }).strict(),
    })
    .strict(),
  z
    .object({
      ...requestBase,
      type: z.literal("project.update"),
      payload: z.object({
        projectId: z.string().uuid(),
        name: z.string().trim().min(1).max(80).optional(),
        groupingMode: z.enum(["repository", "repository-path", "separate"]).nullable().optional(),
        gitRepositoryLimit: z.number().int().min(16).max(1_024).optional(),
        preferences: projectPreferencesSchema.optional(),
        appearance: projectAppearancePatchSchema.optional(),
        expectedUpdatedAt: z.iso.datetime().optional(),
      }).strict(),
    })
    .strict(),
  conversationCreateCommandSchema,
  z
    .object({
      ...requestBase,
      type: z.literal("duo.prepare"),
      payload: z.object({
        launchId: z.string().uuid(),
        prompt: z.string().trim().min(1).max(20_000),
        sides: z.tuple([duoSideSchema, duoSideSchema]),
        comparison: duoComparisonSchema.optional(),
      }).strict(),
    })
    .strict(),
  z
    .object({
      ...requestBase,
      type: z.literal("duo.pending"),
      payload: z.object({
        projectIds: z.array(z.string().uuid()).min(1).max(3),
        page: z.number().int().min(0).max(DUO_PENDING_MAX_PAGES - 1).optional(),
      }).strict(),
    })
    .strict(),
  z
    .object({
      ...requestBase,
      type: z.enum([
        "duo.dispatch",
        "duo.cancel",
        "duo.status",
        "duo.acknowledge",
        "duo.comparison.retry",
        "duo.comparison.cancel",
      ]),
      payload: z.object({ launchId: z.string().uuid() }).strict(),
    })
    .strict(),
  z
    .object({
      ...requestBase,
      type: z.literal("conversation.select"),
      payload: z.object({ conversationId: z.string().uuid() }).strict(),
    })
    .strict(),
  z
    .object({
      ...requestBase,
      type: z.literal("conversation.detail.load"),
      payload: z.object({
        conversationId: z.string().uuid(),
        history: conversationHistoryRequestSchema.optional(),
        subscribe: z.boolean().optional(),
      }).strict(),
    })
    .strict(),
  z.strictObject({
    ...requestBase,
    type: z.literal("conversation.background-tasks.get"),
    payload: z.strictObject({ conversationId: z.uuid(), before: backgroundTaskCursorSchema.nullable() }),
  }),
  z.strictObject({
    ...requestBase,
    type: z.literal("conversation.archived.list"),
    payload: archivedConversationsRequestSchema,
  }),
  z.strictObject({
    ...requestBase,
    type: z.literal("activity.detail.read"),
    payload: z.strictObject({ conversationId: z.uuid(), activityId: z.string().min(1).max(128) }),
  }),
  z
    .object({
      ...requestBase,
      type: z.literal("conversation.detail.subscription"),
      payload: z.object({
        owner: z.enum(RUNTIME_DETAIL_SUBSCRIPTION_OWNERS),
        conversationId: z.string().uuid().nullable(),
      }).strict(),
    })
    .strict(),
  z.strictObject({
    ...requestBase,
    type: z.literal("conversation.context.source.load"),
    payload: z.strictObject(conversationContextSourceFields),
  }),
  z.strictObject({
    ...requestBase,
    type: z.literal("conversation.context.agent.source.load"),
    payload: z.strictObject({
      contextRequestId: z.string().uuid(),
      sourceConversationId: z.string().uuid(),
      targetConversationId: z.string().uuid(),
    }),
  }),
  z.strictObject({
    ...requestBase,
    type: z.literal("conversation.context.agent.respond"),
    payload: z.discriminatedUnion("decision", [
      z.strictObject({
        decision: z.literal("cancel"),
        contextRequestId: z.string().uuid(),
        targetConversationId: z.string().uuid(),
      }),
      z.strictObject({
        decision: z.literal("select"),
        contextRequestId: z.string().uuid(),
        ...conversationContextSelectionFields,
      }),
    ]),
  }),
  z.strictObject({
    ...requestBase,
    type: z.literal("conversation.context.create"),
    payload: z.strictObject(conversationContextSelectionFields),
  }),
  z.strictObject({
    ...requestBase,
    type: z.literal("conversation.context.load"),
    payload: z.strictObject({
      packetId: z.string().uuid(),
      targetConversationId: z.string().uuid(),
    }),
  }),
  z.strictObject({
    ...requestBase,
    type: z.literal("conversation.context.remove"),
    payload: z.strictObject({
      packetId: z.string().uuid(),
      targetConversationId: z.string().uuid(),
    }),
  }),
  z.strictObject({
    ...requestBase,
    type: z.literal("conversation.erp-builds.get"),
    // fresh re-reads the workspace markers instead of using the short cache.
    payload: z.strictObject({ conversationId: z.string().uuid(), fresh: z.literal(true).optional() }),
  }),
  z.strictObject({
    ...requestBase,
    type: z.literal("conversation.erp-builds.set"),
    payload: z.strictObject({
      conversationId: z.string().uuid(),
      policy: z.enum(ERP_BUILD_POLICIES),
    }),
  }),
  z
    .object({
      ...requestBase,
      type: z.literal("conversation.update"),
      payload: z
        .object({
          conversationId: z.string().uuid(),
          title: z.string().trim().min(1).max(120).optional(),
          providerId: providerIdSchema.optional(),
          modelSelection: modelSelectionSchema.optional(),
          model: z.string().trim().max(160).optional(),
          reasoningEffort: z.string().trim().max(40).optional(),
          interactionMode: interactionModeSchema.optional(),
          accessMode: accessModeSchema.optional(),
          pinned: z.boolean().optional(),
          snoozedUntil: z.string().datetime({ offset: true }).nullable().optional(),
        })
        .strict(),
    })
    .strict(),
  z.strictObject({ ...requestBase, type: z.literal("conversation.group.context.get"), payload: groupContextReadSchema }),
  z.strictObject({ ...requestBase, type: z.literal("conversation.group.context.save"), payload: groupContextSaveSchema }),
  z.strictObject({ ...requestBase, type: z.literal("conversation.group.context.draft"), payload: groupContextDraftSchema }),
  z.strictObject({
    ...requestBase,
    type: z.literal("conversation.group.set"),
    payload: z.strictObject({
      conversationId: z.string().uuid(),
      group: conversationGroupSchema.nullable(),
      expectedGroupId: conversationGroupIdSchema.nullable().optional(),
      beforeConversationId: z.string().uuid().nullable().optional(),
    }),
  }),
  z.strictObject({
    ...requestBase,
    type: z.literal("conversation.group.rename"),
    payload: z.strictObject({ groupId: conversationGroupIdSchema, name: conversationGroupNameSchema }),
  }),
  z.strictObject({
    ...requestBase,
    type: z.literal("conversation.group.dissolve"),
    payload: z.strictObject({ groupId: conversationGroupIdSchema }),
  }),
  z.strictObject({
    ...requestBase,
    type: z.literal("conversation.group.restore"),
    payload: z.strictObject({
      previous: conversationGroupRosterSchema,
      leavingGroupId: conversationGroupIdSchema.nullable(),
    }),
  }),
  z.strictObject({
    ...requestBase,
    type: z.literal("conversation.group.move"),
    payload: z.strictObject({
      conversationId: z.string().uuid(),
      offset: z.union([z.literal(-1), z.literal(1)]),
      amongConversationIds: z.array(z.string().uuid()).max(CONVERSATION_GROUP_MEMBERS_MAX),
    }),
  }),
  z.strictObject({
    ...requestBase,
    type: z.literal("conversation.selection.change"),
    payload: conversationSelectionChangePayloadSchema,
  }),
  z.strictObject({
    ...requestBase,
    type: z.literal("conversation.selection.restore"),
    payload: conversationSelectionRestorePayloadSchema,
  }),
  z.strictObject({
    ...requestBase,
    type: z.literal("conversation.settled.restore"),
    payload: z.strictObject({ conversations: z.array(z.strictObject({
      conversationId: z.string().uuid(),
      settledAt: z.string().datetime({ offset: true }).nullable(),
      markedUnreadAt: z.string().datetime({ offset: true }).nullable(),
      lastViewedAt: z.string().datetime({ offset: true }).nullable(),
      snoozedUntil: z.string().datetime({ offset: true }).nullable(),
    })).min(1).max(CONVERSATION_GROUP_MEMBERS_MAX) }),
  }),
  z
    .object({
      ...requestBase,
      type: z.enum([
        "conversation.archive",
        "conversation.unarchive",
        "conversation.settle",
        "conversation.unsettle",
        "conversation.delete",
        "conversation.mark-unread",
        "conversation.regenerate-title",
      ]),
      payload: z.object({ conversationId: z.string().uuid() }).strict(),
    })
    .strict(),
] as const;

export const configurationCommandSchemas = [
  z.object({ ...requestBase, type: z.literal("attachment.storage.get") }).strict(),
  z.object({ ...requestBase, type: z.literal("attachment.storage.cleanup") }).strict(),
  z.object({ ...requestBase, type: z.literal("database.storage.get") }).strict(),
  z.object({ ...requestBase, type: z.literal("database.storage.compact") }).strict(),
  z
    .object({
      ...requestBase,
      type: z.literal("settings.update"),
      payload: z
        .object({
          attachmentStorageGiB: z.union(ATTACHMENT_STORAGE_GIB_OPTIONS.map((value) => z.literal(value))).optional(),
          autoRemoveOldAttachments: z.boolean().optional(),
          theme: z.enum(["system", "light", "dark"]).optional(),
          colorTheme: z.enum(COLOR_THEME_IDS).optional(),
          lightColorTheme: z.enum(COLOR_THEME_IDS).optional(),
          darkColorTheme: z.enum(COLOR_THEME_IDS).optional(),
          lightCustomColor: z.string().regex(/^#[0-9a-f]{6}$/iu).transform((value) => value.toLowerCase()).nullable().optional(),
          darkCustomColor: z.string().regex(/^#[0-9a-f]{6}$/iu).transform((value) => value.toLowerCase()).nullable().optional(),
          mutedCustomColors: z.boolean().optional(),
          compactSidebar: z.boolean().optional(),
          showTimestamps: z.boolean().optional(),
          terminalFontSize: z.number().int().min(11).max(22).optional(),
          defaultProvider: providerIdSchema.optional(),
          defaultModel: z.string().trim().max(160).optional(),
          discordReleaseRepositoryUrl: z.string().trim().max(RELEASE_REPOSITORY_URL_MAX_LENGTH).refine(
            (value) => value === "" || isReleaseRepositoryUrl(value),
            "Release repositories must be HTTPS GitHub or GitLab URLs.",
          ).optional(),
          defaultAccessMode: accessModeSchema.optional(),
          newThreadMode: z.enum(["local", "worktree"]).optional(),
          wrapDiffs: z.boolean().optional(),
          ignoreWhitespace: z.boolean().optional(),
          showThinking: z.boolean().optional(),
          usageDisplayMode: z.enum(["expanded", "compact", "hidden"]).optional(),
          interfaceScale: z.enum(["compact", "default", "comfortable", "large"]).optional(),
          responseDensity: z.enum(["compact", "default", "comfortable"]).optional(),
          defaultCodeWrap: z.boolean().optional(),
          autoCollapseWorkLog: z.boolean().optional(),
          showChangedFileSummaries: z.boolean().optional(),
          autoScrollToFinalAnswer: z.boolean().optional(),
          projectGrouping: z.enum(["repository", "repository-path", "separate"]).optional(),
          autoOpenPlan: z.boolean().optional(),
          confirmDestructiveActions: z.boolean().optional(),
          desktopNotifications: z.boolean().optional(),
          notifyOnlyInBackground: z.boolean().optional(),
          compactOnReturn: z.enum(COMPACT_ON_RETURN_SETTINGS).optional(),
          compactBeforeCacheExpires: z.boolean().optional(),
          claudeAutoCompactWindow: z.number().int().min(AUTO_COMPACT_TOKENS_MIN).max(AUTO_COMPACT_TOKENS_MAX).nullable().optional(),
          codexAutoCompactTokenLimit: z.number().int().min(AUTO_COMPACT_TOKENS_MIN).max(AUTO_COMPACT_TOKENS_MAX).nullable().optional(),
          delegationAutomaticWakes: z.boolean().optional(),
          quotaWarnings: z.object({
            enabled: z.boolean().optional(),
            firstThreshold: z.union(QUOTA_WARNING_THRESHOLDS.map((threshold) => z.literal(threshold))).optional(),
          }).strict().optional(),
          providerIdentityLabels: z.partialRecord(
            providerIdSchema,
            z.string().trim().min(1).max(48).refine(
              (value) => !/[\0\r\n]/u.test(value),
              "Provider labels must stay on one line.",
            ),
          ).optional(),
          keybindings: z.object({
            search: z.enum(APP_SHORTCUT_KEYS),
            "new-chat": z.enum(APP_SHORTCUT_KEYS),
            "toggle-sidebar": z.enum(APP_SHORTCUT_KEYS),
            "toggle-terminal": z.enum(APP_SHORTCUT_KEYS),
            tasks: z.enum(APP_SHORTCUT_KEYS),
            "open-surface": z.enum(APP_SHORTCUT_KEYS),
          }).strict().refine(
            (bindings) => new Set(Object.values(bindings)).size === Object.keys(bindings).length,
            "App shortcuts must use unique keys.",
          ).optional(),
          defaultReasoningEffort: z.string().trim().max(40).optional(),
          defaultInteractionMode: interactionModeSchema.optional(),
          codexBinaryPath: z.string().trim().max(4096).optional(),
          preferredEditor: z.enum(PREFERRED_EDITOR_VALUES).optional(),
          workingIndicator: z.object({
            style: z.enum(WORKING_INDICATOR_STYLES).optional(),
            color: z.enum(WORKING_INDICATOR_COLORS).optional(),
            customColor: z.string().regex(/^#[0-9a-f]{6}$/u).optional(),
            glow: z.boolean().optional(),
            activity: z.boolean().optional(),
            speed: z.enum(WORKING_INDICATOR_SPEEDS).optional(),
          }).strict().optional(),
          completionSound: z.object({
            enabled: z.boolean().optional(),
            sound: z.string().refine(
              (value) => isBuiltInCompletionSound(value) || isCompletionSoundFile(value),
              "Completion sounds must be built in or imported.",
            ).optional(),
            library: z.unknown().refine(
              isCompletionSoundLibrary,
              "Imported completion sounds must be unique, named files.",
            ).optional(),
            longRunsOnly: z.boolean().optional(),
            longRunSeconds: z.number().int()
              .min(COMPLETION_SOUND_LONG_RUN_MIN_SECONDS)
              .max(COMPLETION_SOUND_LONG_RUN_MAX_SECONDS).optional(),
          }).strict().optional(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      ...requestBase,
      type: z.literal("backend.profile.get"),
      payload: z.object({ profileId: modelBackendProfileIdSchema }).strict(),
    })
    .strict(),
  z
    .object({
      ...requestBase,
      type: z.literal("backend.profile.create"),
      payload: modelBackendProfileDraftSchema,
    })
    .strict(),
  z
    .object({
      ...requestBase,
      type: z.literal("backend.profile.update"),
      payload: z.object({
        profileId: modelBackendProfileIdSchema,
        update: modelBackendProfileUpdateSchema,
      }).strict(),
    })
    .strict(),
  z
    .object({
      ...requestBase,
      type: z.literal("backend.profile.credential-revision"),
      payload: modelBackendCredentialRevisionSchema,
    })
    .strict(),
  z
    .object({
      ...requestBase,
      type: z.literal("backend.profile.probe"),
      payload: modelBackendProfileProbeSchema,
    })
    .strict(),
  z
    .object({
      ...requestBase,
      type: z.literal("backend.profile.discover-models"),
      payload: modelBackendProfileDiscoverModelsSchema,
    })
    .strict(),
  z
    .object({
      ...requestBase,
      type: z.literal("backend.profile.delete"),
      payload: z.object({ profileId: modelBackendProfileIdSchema }).strict(),
    })
    .strict(),
  z
    .object({
      ...requestBase,
      type: z.literal("backend.default.set"),
      payload: modelBackendDefaultInputSchema,
    })
    .strict(),
  z
    .object({
      ...requestBase,
      type: z.literal("backend.default.clear"),
      payload: z.object({ projectId: z.string().uuid().nullable() }).strict(),
    })
    .strict(),
  z
    .object({
      ...requestBase,
      type: z.literal("settings.default-model.set"),
      payload: z
        .object({
          defaultProvider: providerIdSchema,
          defaultModel: z.string().trim().max(160),
          defaultReasoningEffort: z.string().trim().max(40),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      ...requestBase,
      type: z.literal("settings.restore-defaults"),
      payload: z.object({}).strict(),
    })
    .strict(),
] as const;
