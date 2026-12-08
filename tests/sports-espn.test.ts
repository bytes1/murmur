import { describe, expect, it, vi } from "vitest";
import {
  createEspnSportsProvider,
  createFederalRegisterProvider,
  fetchHistoricalObservation,
  parseEspnSourceIdentifier,
} from "../packages/data-providers/src/index";
import { evaluateResolution } from "../packages/oracle/src/index";
import { parseWorkflowConfig } from "../apps/runtime/src/workflows/config";
import { runAttributedResearch } from "../apps/runtime/src/workflows/research";
import {
  questionTemplates,
  validateEvent,
  validateProposal,
} from "../apps/runtime/src/workflows/proposals";
import { selectCategoryOrderForSlot } from "../apps/runtime/src/inngest/client";

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("ESPN sports provider, Sentinel rules, deterministic oracle, and Inngest rotation", () => {
  const now = new Date("2026-12-07T18:00:00.000Z");

  const scheduledNbaEvent = {
    id: "401937103",
    date: "2026-12-08T00:00Z",
    shortName: "MIA @ IND",
    status: { type: { name: "STATUS_SCHEDULED", state: "pre", completed: false } },
    competitions: [
      {
        date: "2026-12-08T00:00Z",
        status: { type: { name: "STATUS_SCHEDULED", state: "pre", completed: false } },
        competitors: [
          {
            id: "11",
            homeAway: "home",
            score: "0",
            team: { id: "11", abbreviation: "IND", shortDisplayName: "Pacers" },
          },
          {
            id: "14",
            homeAway: "away",
            score: "0",
            team: { id: "14", abbreviation: "MIA", shortDisplayName: "Heat" },
          },
        ],
      },
    ],
  };

  const completedNflLoss = {
    id: "401873096",
    date: "2026-12-04T01:15Z",
    status: { type: { name: "STATUS_FINAL", state: "post", completed: true } },
    competitions: [
      {
        date: "2026-12-04T01:15Z",
        status: { type: { name: "STATUS_FINAL", state: "post", completed: true } },
        competitors: [
          {
            id: "14",
            homeAway: "home",
            score: "10",
            winner: false,
            team: { id: "14", abbreviation: "LAR", shortDisplayName: "Rams" },
          },
          {
            id: "12",
            homeAway: "away",
            score: "17",
            winner: true,
            team: { id: "12", abbreviation: "KC", shortDisplayName: "Chiefs" },
          },
        ],
      },
    ],
  };

  const completedNbaWin = {
    ...scheduledNbaEvent,
    status: { type: { name: "STATUS_FINAL", state: "post", completed: true } },
    competitions: [
      {
        date: "2026-12-08T00:00Z",
        status: { type: { name: "STATUS_FINAL", state: "post", completed: true } },
        competitors: [
          {
            id: "11",
            homeAway: "home",
            score: "114",
            winner: true,
            team: { id: "11", abbreviation: "IND", shortDisplayName: "Pacers" },
          },
          {
            id: "14",
            homeAway: "away",
            score: "108",
            winner: false,
            team: { id: "14", abbreviation: "MIA", shortDisplayName: "Heat" },
          },
        ],
      },
    ],
  };

  const completedSoccerDraw = {
    id: "401879212",
    date: "2026-12-06T14:00Z",
    status: { type: { name: "STATUS_FULL_TIME", state: "post", completed: true } },
    competitions: [
      {
        date: "2026-12-06T14:00Z",
        status: { type: { name: "STATUS_FULL_TIME", state: "post", completed: true } },
        competitors: [
          {
            id: "368",
            homeAway: "home",
            score: "2",
            winner: false,
            team: { id: "368", abbreviation: "EVE", shortDisplayName: "Everton" },
          },
          {
            id: "370",
            homeAway: "away",
            score: "2",
            winner: false,
            team: { id: "370", abbreviation: "FUL", shortDisplayName: "Fulham" },
          },
        ],
      },
    ],
  };

  it("discovers scheduled ESPN games, passes Sentinel validation, and resolves deterministically across win/loss/draw/incomplete", async () => {
    const laterGame = {
      ...scheduledNbaEvent,
      id: "401937104",
      date: "2026-12-12T00:00Z",
      competitions: [{ ...scheduledNbaEvent.competitions[0], date: "2026-12-12T00:00Z" }],
    };
    const mockFetch: typeof fetch = async (input) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (url.pathname.endsWith("/basketball/nba/scoreboard")) {
        const date = url.searchParams.get("dates");
        return mockJsonResponse({ events: date === "20261207" ? [scheduledNbaEvent] : date === "20261211" ? [laterGame] : [] });
      }
      if (url.pathname.endsWith("/basketball/nba/scoreboard/401937103")) {
        return mockJsonResponse(scheduledNbaEvent);
      }
      if (url.pathname.endsWith("/basketball/nba/scoreboard/401937104")) {
        return mockJsonResponse(laterGame);
      }
      return mockJsonResponse({ events: [] });
    };

    const provider = createEspnSportsProvider(["basketball/nba"], mockFetch);
    const events = await provider.discoverEvents(now);
    expect(events).toHaveLength(2);
    const ev = events[0]!;
    expect(ev.category).toBe("sports");
    expect(ev.providerId).toBe("espn-scoreboard");
    expect(ev.sourceIdentifier).toBe("basketball/nba:401937103:11");
    expect(parseEspnSourceIdentifier(ev.sourceIdentifier)?.league.label).toBe("NBA");

    const config = parseWorkflowConfig({ ENABLE_SPORTS_DISCOVERY: "true" });
    expect(() => validateEvent(ev, config, now)).not.toThrow();
    expect(events[1]?.tradingEndAtUtc).toBe("2026-12-11T23:55:00.000Z");
    expect(new URL(events[1]!.historicalCheck.sourceUrl).searchParams.get("dates")).toBe("20261211");
    expect(() => validateEvent(events[1]!, config, now)).not.toThrow();

    const model = { id: "fixture", research: vi.fn(), propose: vi.fn() };
    expect(ev.referenceKind).toBe("forecast");
    await expect(runAttributedResearch(model, ev, config, now)).resolves.toMatchObject({
      model: "policy/sports-source-v1",
      assessment: { suitable: true },
    });
    await expect(runAttributedResearch(model, { ...ev, reference: { ...ev.reference, sourceUrl: ev.reference.sourceUrl + "0" } },
      config, now)).rejects.toThrow("INVALID_SPORTS_SOURCE");
    await expect(runAttributedResearch(model, ev, config, new Date(ev.tradingEndAtUtc))).rejects.toThrow("EVENT_TOO_LATE");
    expect(model.research).not.toHaveBeenCalled();

    const templates = questionTemplates(ev);
    expect(templates.GT).toBe("Will Pacers beat Heat (NBA)?");
    expect(templates.GTE).toBe("Will Pacers defeat Heat (NBA)?");

    const validated = await validateProposal(
      ev,
      {
        question: templates.GT,
        comparison: "GT",
        initialProbabilityBps: 5400,
        liquidityMicro: "25000000",
        preferredMechanism: "AMM",
        mechanismReason: "Short-window sports market with funded AMM liquidity.",
        confidenceBps: 7200,
      },
      config,
      now,
    );
    expect(validated.rules.type).toBe("SPORTS_MATCH_WINNER");
    expect(validated.rules.threshold).toBe("0");

    // 1. Before match finishes: historical fetcher returns null -> oracle evaluates UNKNOWN
    const pendingObs = await fetchHistoricalObservation(
      {
        providerId: "espn-scoreboard",
        assetOrEventId: ev.sourceIdentifier,
        observationTimestamp: validated.rules.observationTimestamp,
        observationRule: "MATCH_FINAL_RESULT",
      },
      { request: mockFetch, nowSeconds: () => Math.floor(now.getTime() / 1000) + 10_000 },
    );
    expect(pendingObs).toBeNull();
    const pendingEval = evaluateResolution({
      rules: validated.rules,
      rulesHash: validated.rulesHash,
      expectedRulesHash: validated.rulesHash,
      observation: pendingObs,
      evidenceIds: [],
    });
    expect(pendingEval.outcome).toBe("UNKNOWN");

    // 2. Final NBA home win -> YES
    const winObs = await fetchHistoricalObservation(
      {
        providerId: "espn-scoreboard",
        assetOrEventId: ev.sourceIdentifier,
        observationTimestamp: validated.rules.observationTimestamp,
        observationRule: "MATCH_FINAL_RESULT",
      },
      {
        request: async () => mockJsonResponse(completedNbaWin),
        nowSeconds: () => validated.rules.observationTimestamp + 60,
      },
    );
    expect(winObs?.value).toBe("1");
    expect(winObs?.unit).toBe("WIN");
    const winEval = evaluateResolution({
      rules: validated.rules,
      rulesHash: validated.rulesHash,
      expectedRulesHash: validated.rulesHash,
      observation: winObs,
      evidenceIds: ["ev-win"],
    });
    expect(winEval.outcome).toBe("YES");
    expect(winEval.reasonCode).toBe("DETERMINISTIC_SPORTS_EVALUATED");

    // 3. Final NFL home loss -> NO
    const lossObs = await fetchHistoricalObservation(
      {
        providerId: "espn-scoreboard",
        assetOrEventId: "football/nfl:401873096:14",
        observationTimestamp: validated.rules.observationTimestamp,
        observationRule: "MATCH_FINAL_RESULT",
      },
      {
        request: async () => mockJsonResponse(completedNflLoss),
        nowSeconds: () => validated.rules.observationTimestamp + 60,
      },
    );
    expect(lossObs?.value).toBe("0");
    const lossEval = evaluateResolution({
      rules: { ...validated.rules, sourceIdentifier: "football/nfl:401873096:14" },
      rulesHash: validated.rulesHash,
      expectedRulesHash: validated.rulesHash,
      observation: lossObs,
      evidenceIds: ["ev-loss"],
    });
    expect(lossEval.outcome).toBe("NO");

    // 4. Final EPL draw (2-2) -> NO for "Will Everton beat Fulham?"
    const drawObs = await fetchHistoricalObservation(
      {
        providerId: "espn-scoreboard",
        assetOrEventId: "soccer/eng.1:401879212:368",
        observationTimestamp: validated.rules.observationTimestamp,
        observationRule: "MATCH_FINAL_RESULT",
      },
      {
        request: async () => mockJsonResponse(completedSoccerDraw),
        nowSeconds: () => validated.rules.observationTimestamp + 60,
      },
    );
    expect(drawObs?.value).toBe("0");
    const drawEval = evaluateResolution({
      rules: { ...validated.rules, sourceIdentifier: "soccer/eng.1:401879212:368" },
      rulesHash: validated.rulesHash,
      expectedRulesHash: validated.rulesHash,
      observation: drawObs,
      evidenceIds: ["ev-draw"],
    });
    expect(drawEval.outcome).toBe("NO");
  });

  it("discovers US Federal Register politics events, validates Sentinel rules, and resolves deterministically", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      const order = url.searchParams.get("order");
      const pubDate = url.searchParams.get("conditions[publication_date][is]");
      const docType = url.searchParams.get("conditions[type][]");
      if (order === "newest") {
        return mockJsonResponse({ count: 10000, results: [{ document_number: "2026-24804", publication_date: "2026-12-07" }] });
      }
      if (pubDate === "2026-12-07" && docType === "PRESDOCU") {
        return mockJsonResponse({ count: 0, results: [] });
      }
      if (pubDate === "2026-12-07" && docType === "RULE") {
        return mockJsonResponse({ count: 10, results: [] });
      }
      if (pubDate === "2026-12-08" && !docType) {
        return mockJsonResponse({ count: 95, results: [] });
      }
      if (pubDate === "2026-12-08" && docType === "PRESDOCU") {
        return mockJsonResponse({ count: 2, results: [] });
      }
      if (pubDate === "2026-12-09" && !docType) {
        return mockJsonResponse({ count: 0, results: [] }); // holiday / unpublished issue
      }
      return mockJsonResponse({ count: 0, results: [] });
    };

    const provider = createFederalRegisterProvider(["PRESDOCU", "RULE"], mockFetch);
    const events = await provider.discoverEvents(now);
    expect(events).toHaveLength(10);
    expect(events.some((event) => event.sourceIdentifier === "RULE:2026-12-14")).toBe(true);
    const pres = events[0]!;
    expect(pres.category).toBe("politics");
    expect(pres.providerId).toBe("federal-register");
    expect(pres.sourceIdentifier).toBe("PRESDOCU:2026-12-08");

    const config = parseWorkflowConfig({ ENABLE_POLITICS_DISCOVERY: "true" });
    expect(() => validateEvent(pres, config, now)).not.toThrow();

    const templates = questionTemplates(pres);
    expect(templates.GT).toBe("Will US issue a Presidential Doc on 2026-12-08?");
    const validated = await validateProposal(
      pres,
      {
        question: templates.GT,
        comparison: "GT",
        initialProbabilityBps: 4500,
        liquidityMicro: "25000000",
        preferredMechanism: "AMM",
        mechanismReason: "Official daily Federal Register resolution.",
        confidenceBps: 7000,
      },
      config,
      now,
    );
    expect(validated.rules.type).toBe("OFFICIAL_RECORD_COUNT");
    expect(validated.rules.threshold).toBe("0");

    // 1. After observation time on a published day with 2 Presidential Docs -> YES
    const obs = await fetchHistoricalObservation(
      {
        providerId: "federal-register",
        assetOrEventId: "PRESDOCU:2026-12-08",
        observationTimestamp: validated.rules.observationTimestamp,
        observationRule: "DAILY_PUBLICATION_COUNT",
      },
      { request: mockFetch, nowSeconds: () => validated.rules.observationTimestamp + 60 },
    );
    expect(obs?.value).toBe("2");
    const evalYes = evaluateResolution({
      rules: validated.rules,
      rulesHash: validated.rulesHash,
      expectedRulesHash: validated.rulesHash,
      observation: obs,
      evidenceIds: ["ev-pol-1"],
    });
    expect(evalYes.outcome).toBe("YES");
    expect(evalYes.reasonCode).toBe("DETERMINISTIC_OFFICIAL_RECORD_EVALUATED");

    // 2. Federal holiday (dailyTotalDocuments = 0) -> null -> UNKNOWN (escalated, never false NO)
    const holidayObs = await fetchHistoricalObservation(
      {
        providerId: "federal-register",
        assetOrEventId: "PRESDOCU:2026-12-09",
        observationTimestamp: validated.rules.observationTimestamp,
        observationRule: "DAILY_PUBLICATION_COUNT",
      },
      { request: mockFetch, nowSeconds: () => validated.rules.observationTimestamp + 60 },
    );
    expect(holidayObs).toBeNull();
  });

  it("rotates categories across 6-hour UTC slots and honors explicit category overrides", () => {
    expect(selectCategoryOrderForSlot("2026-12-07T00:00:00.000Z", undefined, { sports: true, weather: true, politics: true })).toEqual([
      "crypto",
      "sports",
      "weather",
      "politics",
    ]);
    expect(selectCategoryOrderForSlot("2026-12-07T06:00:00.000Z", undefined, { sports: true, weather: true, politics: true })).toEqual([
      "sports",
      "crypto",
      "weather",
      "politics",
    ]);
    expect(selectCategoryOrderForSlot("2026-12-07T12:00:00.000Z", undefined, { sports: true, weather: true, politics: true })).toEqual([
      "weather",
      "politics",
      "crypto",
      "sports",
    ]);
    expect(selectCategoryOrderForSlot("2026-12-07T18:00:00.000Z", undefined, { sports: true, weather: false, politics: true })).toEqual([
      "politics",
      "sports",
      "crypto",
    ]);
    // Explicit override restricts strictly to the requested category
    expect(selectCategoryOrderForSlot("2026-12-07T00:00:00.000Z", "politics", { sports: true, weather: false, politics: true })).toEqual([
      "politics",
    ]);
  });
});
