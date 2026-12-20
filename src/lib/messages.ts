import type { StrokeDocument } from '@/components/handwriting-canvas';
import { arrivalMs, flightTiming } from '@/lib/flight-progress';
import type { FlightLogRow } from '@/lib/flight-story';
import {
  cosmeticErrorText,
  cosmeticFailureFromMessage,
  resolveStationery,
  stationeryParams,
  type CosmeticFailure,
  type FoldId,
  type InkId,
  type PaperId,
  type PenId,
  type Stationery,
} from '@/lib/stationery-core';
import { supabase } from '@/lib/supabase';

export type FlightMessage = {
  id: string;
  sender_id: string;
  recipient_id: string;
  content_type: 'typed' | 'handwritten';
  // The letter itself, and what it's written with. For a plane flying TO
  // you these are null until it lands (public.visible_messages); the
  // sender always gets them. See 20261221120000_letter_stationery.sql.
  content_text: string | null;
  content_strokes: StrokeDocument | null;
  pen_style: PenId | null;
  ink_color: InkId | null;
  paper_style: PaperId | null;
  // The plane's shape: always readable, also while it flies.
  fold: FoldId;
  departed_at: string;
  // bigint in Postgres (Standard flights can run for weeks); well within
  // JS's safe integer range.
  duration_ms: number;
  landed_at: string | null;
  status: 'in_flight' | 'landed';
  delivery_mode: DeliveryMode;
  // DEV-ONLY(time-scale): how much a dev tester sped this flight up; null
  // for every real flight.
  dev_time_scale: number | null;
  created_at: string;
  // Step 9: progress at the flight's last re-timing, and when (null =
  // departed_at). Only the server sets them; see src/lib/flight-progress.ts.
  // Old rows read 0 / null, which is the plain departed_at..arrival flight.
  progress_anchor: number;
  progress_anchor_at: string | null;
};

export type DeliveryMode = 'standard' | 'express';

export class ExpressNotAvailableError extends Error {
  constructor() {
    super('Express isn’t available on this account yet.');
    this.name = 'ExpressNotAvailableError';
  }
}

// What this account may choose in Compose. Only the caller's own status;
// send_message enforces the same rules whatever the app shows.
export type SendOptions = {
  expressAvailable: boolean;
  // DEV-ONLY(time-scale)
  devTimeScaleAvailable: boolean;
};

const NO_SEND_OPTIONS: SendOptions = { expressAvailable: false, devTimeScaleAvailable: false };

export async function fetchSendOptions(): Promise<SendOptions> {
  const { data, error } = await supabase.rpc('get_send_options');
  if (error) throw error;
  const row = (Array.isArray(data) ? data[0] : data) as
    | { express_available: boolean; dev_time_scale_available: boolean }
    | undefined;
  if (!row) return NO_SEND_OPTIONS;
  return {
    expressAvailable: row.express_available === true,
    devTimeScaleAvailable: row.dev_time_scale_available === true,
  };
}

export class SendLimitExceededError extends Error {
  constructor() {
    super('Daily free-send limit reached');
    this.name = 'SendLimitExceededError';
  }
}

// First contact (20261219120000_first_contact.sql): a plane to someone who
// hasn't accepted you waits as a "hello", and only one may wait at a time.
export class FirstPlaneWaitingError extends Error {
  constructor() {
    super('Your first plane is still waiting for a reply');
    this.name = 'FirstPlaneWaitingError';
  }
}

// A pen, ink or paper this account can't use yet ('locked': paid, the Shop
// isn't open) or that doesn't fit this letter ('invalid').
export class StationeryError extends Error {
  readonly failure: CosmeticFailure;
  constructor(failure: CosmeticFailure) {
    super(cosmeticErrorText(failure));
    this.name = 'StationeryError';
    this.failure = failure;
  }
}

export class RecipientBlockedByYouError extends Error {
  constructor() {
    super('You’ve blocked this person. Unblock them to send.');
    this.name = 'RecipientBlockedByYouError';
  }
}

// departed_at/duration_ms are chosen server-side (public.send_message) --
// see 20261218120000_flight_timing.sql -- so a client can't fabricate its
// own flight timing. The app only asks for a delivery mode.
export async function sendMessage(params: {
  recipientId: string;
  contentType: 'typed' | 'handwritten';
  contentText?: string;
  contentStrokes?: StrokeDocument;
  // Omitted: Ballpoint (handwriting only), Ink black, Plain, Dart.
  stationery?: Partial<Stationery>;
  deliveryMode?: DeliveryMode;
  // DEV-ONLY(time-scale): dev testers only; the server refuses anyone else.
  devTimeScale?: number;
}): Promise<FlightMessage> {
  const { data, error } = await supabase.rpc('send_message', {
    p_recipient_id: params.recipientId,
    p_content_type: params.contentType,
    p_content_text: params.contentText ?? null,
    p_content_strokes: params.contentStrokes ?? null,
    ...stationeryParams(resolveStationery(params.contentType, params.stationery)),
    p_delivery_mode: params.deliveryMode ?? 'standard',
    p_dev_time_scale: params.devTimeScale ?? 1,
  });
  if (error) {
    if (error.message.includes('SEND_LIMIT_EXCEEDED')) throw new SendLimitExceededError();
    if (error.message.includes('EXPRESS_NOT_AVAILABLE')) throw new ExpressNotAvailableError();
    if (error.message.includes('FIRST_PLANE_WAITING')) throw new FirstPlaneWaitingError();
    if (error.message.includes('RECIPIENT_BLOCKED_BY_YOU')) throw new RecipientBlockedByYouError();
    const cosmetic = cosmeticFailureFromMessage(error.message);
    if (cosmetic) throw new StationeryError(cosmetic);
    throw error;
  }
  return data as FlightMessage;
}

// Letters are read through public.visible_messages, never the messages
// table: the view blanks a letter's content until it lands for its
// recipient (the table refuses those columns to the app altogether).
export async function fetchMessage(messageId: string): Promise<FlightMessage> {
  const { data, error } = await supabase
    .from('visible_messages')
    .select('*')
    .eq('id', messageId)
    .single();
  if (error) throw error;
  return data as FlightMessage;
}

// Re-checked server-side against departed_at + duration_ms before it
// actually writes landed_at -- see land_message in the same migration.
// NotYetLandedError: the server's arrival is later than this app thought
// (its copy of the timing is stale); reload the letter.
export class NotYetLandedError extends Error {
  constructor() {
    super('Not landed yet');
    this.name = 'NotYetLandedError';
  }
}

export async function landMessage(messageId: string): Promise<FlightMessage> {
  const { data, error } = await supabase.rpc('land_message', { p_message_id: messageId });
  if (error) {
    if (error.message.includes('NOT_YET_LANDED')) throw new NotYetLandedError();
    throw error;
  }
  return data as FlightMessage;
}

// The flight log both people see (public.get_flight_log): departure, the
// story moments the plane has reached, landing. Oldest first.
export async function fetchFlightLog(messageId: string): Promise<FlightLogRow[]> {
  const { data, error } = await supabase.rpc('get_flight_log', { p_message_id: messageId });
  if (error) throw error;
  return (data ?? []) as FlightLogRow[];
}

export type InboxEntry = {
  message: FlightMessage;
  direction: 'sent' | 'received';
  otherParty: { id: string; handle: string | null; displayName: string | null };
};

// Two-step fetch, same shape as Tracking's message-then-profile load:
// visible_messages (your own planes, and delivered planes to you, sealed
// until they land) covers step one, and profiles is a view with no FK for PostgREST to embed through
// (see contacts.ts), so the other-party names are batched in a second query
// rather than joined.
export async function listInboxMessages(userId: string): Promise<InboxEntry[]> {
  const { data, error } = await supabase
    .from('visible_messages')
    .select('*')
    .or(`sender_id.eq.${userId},recipient_id.eq.${userId}`)
    .order('departed_at', { ascending: false });
  if (error) throw error;

  const messages = (data ?? []) as FlightMessage[];
  if (messages.length === 0) return [];

  const otherPartyId = (message: FlightMessage) =>
    message.sender_id === userId ? message.recipient_id : message.sender_id;

  const otherIds = Array.from(new Set(messages.map(otherPartyId)));
  const { data: profiles, error: profilesError } = await supabase
    .from('profiles')
    .select('id, handle, display_name')
    .in('id', otherIds);
  if (profilesError) throw profilesError;

  const profileById = new Map((profiles ?? []).map((p) => [p.id, p]));

  return messages.map((message) => {
    const otherId = otherPartyId(message);
    const p = profileById.get(otherId);
    return {
      message,
      direction: message.sender_id === userId ? 'sent' : 'received',
      otherParty: { id: otherId, handle: p?.handle ?? null, displayName: p?.display_name ?? null },
    };
  });
}

// A plane counts as landed once the server says so, or once its arrival
// time has passed -- landing is only written when someone has Tracking open
// (or by the sweep), so status can lag behind the clock.
export function hasLanded(message: FlightMessage, now: number): boolean {
  if (message.status === 'landed') return true;
  return arrivalMs(flightTiming(message)) <= now;
}

export function remainingFlightMs(message: FlightMessage, now: number): number {
  return arrivalMs(flightTiming(message)) - now;
}

// The most recent thing that happened to a plane, for ordering people on
// the Inbox wall.
export function lastActivityMs(message: FlightMessage): number {
  const departed = new Date(message.departed_at).getTime();
  return message.landed_at ? Math.max(departed, new Date(message.landed_at).getTime()) : departed;
}
