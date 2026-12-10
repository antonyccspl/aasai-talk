import { supabase, withSupabaseRequestTimeout } from "./supabase";

export type CallIssue = "audio" | "video" | "dropped" | "behaviour" | "other";

/**
 * Saves how a call went. Members can rate the Host 1-5 stars; both sides can
 * mark the call good or poor with reasons.
 */
export async function submitCallFeedback(
  phone: string,
  callId: string,
  feedback: { rating?: number | null; quality?: "good" | "poor" | null; issues?: CallIssue[] },
) {
  const { error } = await withSupabaseRequestTimeout((signal) =>
    supabase
      .rpc("submit_phone_call_feedback", {
        input_phone: phone,
        input_call_id: callId,
        input_rating: feedback.rating ?? null,
        input_quality: feedback.quality ?? null,
        input_issues: feedback.issues ?? [],
      })
      .abortSignal(signal),
  );
  if (error) throw error;
}
