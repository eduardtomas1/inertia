import { reviewTeamInspectionSchema, reviewTeamStateSchema, reviewTeamWriterDraftSchema } from "../review-teams";
import type { UnknownRecord } from "./server-event-fields";

export const reviewTeamResultValidators = {
  "review.team.state": (value: UnknownRecord) => reviewTeamStateSchema.safeParse(value).success,
  "review.team.inspection": (value: UnknownRecord) => reviewTeamInspectionSchema.safeParse(value).success,
  "review.team.draft": (value: UnknownRecord) => reviewTeamWriterDraftSchema.safeParse(value).success,
};
