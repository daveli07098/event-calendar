"use client";

import { WORLDCUP_ENABLED } from "@/lib/features";
import { useEffect, useState } from "react";
import {
  isWorldCupEvent,
  parseGroupMatch,
  parseKnockoutMatch,
} from "@/lib/worldcup";
import type { EventType } from "@/types";

/** A normalized World Cup fixture, group-stage or knockout. */
export interface WorldCupFixture {
  eventId: string;
  home: string;
  away: string;
  kickoff: string; // ISO
  /** "A".."L" for group games, or an EN round label for knockouts. */
  stage: string;
  isKnockout: boolean;
}

const TOURNAMENT_START = "2026-06-01T00:00:00.000Z";
const TOURNAMENT_END = "2026-07-31T23:59:59.000Z";

/** True while `nowMs` is inside the tournament window — outside it there is
 *  nothing live to track, so callers skip fetching and ticking entirely. */
export function isInTournamentWindow(nowMs: number = Date.now()): boolean {
  return nowMs >= Date.parse(TOURNAMENT_START) && nowMs <= Date.parse(TOURNAMENT_END);
}

// Module-level cache: the banner extras, tab flair etc. all call the hook, so
// they share one request. A failed load is evicted so a later mount can retry.
let fixturesPromise: Promise<WorldCupFixture[]> | null = null;

function loadFixtures(): Promise<WorldCupFixture[]> {
  if (!fixturesPromise) {
    fixturesPromise = fetch(`/api/events?start=${TOURNAMENT_START}&end=${TOURNAMENT_END}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((json: unknown) => {
        const events = Array.isArray(json)
          ? (json as EventType[]).filter(isWorldCupEvent)
          : [];
        return events
          .map(toFixture)
          .filter((f): f is WorldCupFixture => f !== null)
          .sort((a, b) => a.kickoff.localeCompare(b.kickoff));
      })
      .catch(() => {
        fixturesPromise = null;
        return [];
      });
  }
  return fixturesPromise;
}

/** Test hook: drop the shared fixtures promise. */
export function resetWorldCupFixturesCache(): void {
  fixturesPromise = null;
}

function toFixture(e: EventType): WorldCupFixture | null {
  const g = parseGroupMatch(e);
  if (g) {
    return {
      eventId: g.eventId,
      home: g.home,
      away: g.away,
      kickoff: g.kickoff,
      stage: g.group,
      isKnockout: false,
    };
  }
  const k = parseKnockoutMatch(e);
  if (k) {
    return {
      eventId: k.eventId,
      home: k.home,
      away: k.away,
      kickoff: k.kickoff,
      stage: k.roundLabel,
      isKnockout: true,
    };
  }
  return null;
}

/**
 * Loads every World Cup fixture in the tournament window, kickoff-sorted.
 * Fetches once when `enabled` flips true; degrades to an empty list on error so
 * the banner simply hides its live strip rather than breaking.
 */
export function useWorldCupMatches(enabled: boolean): {
  matches: WorldCupFixture[];
  loaded: boolean;
} {
  const [matches, setMatches] = useState<WorldCupFixture[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!WORLDCUP_ENABLED || !enabled || loaded) return;
    let cancelled = false;
    loadFixtures().then((fixtures) => {
      if (cancelled) return;
      setMatches(fixtures);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, loaded]);

  return { matches, loaded };
}
