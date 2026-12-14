import { expect, it } from "vitest";
import { catalogPresentation, explorePolicy } from "../config/explore.js";
import { buildExplorePreference } from "../services/exploreRecommendations.js";

it.each([
  [0, "small"], [1, "small"], [10, "small"], [11, "browse"], [20, "browse"], [21, "collections"],
  [30, "collections"], [50, "collections"], [51, "recommendations"], [100, "recommendations"],
  [101, "advanced"], [1000, "advanced"],
])("chooses the catalog stage for %i accessible works", (count, stage) => {
  const result = catalogPresentation(count, [], explorePolicy({}));
  expect(result).toMatchObject({ stage, showFilters: count >= 11, features: { list: true, collections: false } });
});

it("requires enough distinct popular genres for optional collections", () => {
  const policy = explorePolicy({ EXPLORE_COLLECTIONS_ENABLED: "true", EXPLORE_COLLECTIONS_MIN_WORKS: "18",
    EXPLORE_ADVANCED_METADATA_ENABLED: "true" });
  expect(catalogPresentation(50, [{ genre: "Fantastik", count: 45 }, { genre: "Romantik", count: 5 }], policy)
    .features.collections).toBe(false);
  const diverse = ["Fantastik", "Romantik", "Gotik"].map(genre => ({ genre, count: 7 }));
  expect(catalogPresentation(21, diverse, policy).features.collections).toBe(true);
  expect(catalogPresentation(17, diverse, policy).features.collections).toBe(false);
  expect(catalogPresentation(10, [], policy).features.newWorks).toBe(false);
  expect(explorePolicy({}).features.personalized).toBe(false);
});

it("does not learn preferences from page views, comments alone, or repeated actions on one work", () => {
  const now = Date.now(), at = new Date(now);
  const works = ["1", "2", "3"].map(_id => ({ _id, universe: { genres: ["Gotik"] } }));
  const policy = explorePolicy({});
  expect(buildExplorePreference(works, [], policy, now)).toBeNull();
  expect(buildExplorePreference(works, works.map(({ _id }) => ({ work: _id, kind: "commented", at })), policy, now)).toBeNull();
  const repeated = Array.from({ length: 50 }, () => ({ work: "1", kind: "saved", at }));
  expect(buildExplorePreference(works, repeated, policy, now)).toBeNull();
  expect(buildExplorePreference(works, [...repeated, { work: "2", kind: "view", at }], policy, now)).toBeNull();
});

it("caps per-work strength, learns recent genres, and can use existing optional metadata", () => {
  const now = Date.now(), at = new Date(now);
  const older = new Date(now - 120 * 86400000);
  const works = [
    { _id: "1", universe: { genres: ["Gotik"] }, tags: ["Gizem"], publicChapters: [{ _id: "a" }] },
    { _id: "2", universe: { genres: ["Polisiye"] }, tags: ["Gizem"] },
    { _id: "3", universe: { genres: ["Polisiye"] } },
  ];
  const policy = explorePolicy({ EXPLORE_ADVANCED_METADATA_ENABLED: "true" });
  const result = buildExplorePreference(works, [
    { work: "1", kind: "completion", chapter: "a", at: older },
    { work: "1", kind: "reading", chapter: "a", at: older },
    { work: "1", kind: "saved", at: older },
    { work: "1", kind: "completion", chapter: "held", at },
    { work: "2", kind: "liked", at },
    ...["liked", "saved", "listed", "commented"].map(kind => ({ work: "3", kind, at })),
  ], policy, now);
  expect(result.interests.get("genre:gotik")).toBe(1.5);
  expect(result.interests.get("genre:polisiye")).toBe(6);
  expect(result.interests.get("tag:gizem")).toBe(2.5);
  expect(result.interactedWorkIds.size).toBe(3);
});
