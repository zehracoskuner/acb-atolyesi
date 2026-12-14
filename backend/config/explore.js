const number = (raw, fallback, min = 1) => {
  const value = Number(raw);
  return Number.isFinite(value) && value >= min ? value : fallback;
};

const enabled = (value, fallback = false) => value === undefined ? fallback : value === "true";

export function explorePolicy(env = process.env) {
  const browse = Math.ceil(number(env.EXPLORE_BROWSE_MIN_WORKS, 11));
  const collections = Math.max(browse, Math.ceil(number(env.EXPLORE_COLLECTIONS_MIN_WORKS, 21)));
  const recommendations = Math.max(collections, Math.ceil(number(env.EXPLORE_RECOMMENDATIONS_MIN_WORKS, 51)));
  const advanced = Math.max(recommendations, Math.ceil(number(env.EXPLORE_ADVANCED_MIN_WORKS, 101)));
  return {
    thresholds: { browse, collections, recommendations, advanced },
    features: {
      list: enabled(env.EXPLORE_LIST_ENABLED, true),
      collections: enabled(env.EXPLORE_COLLECTIONS_ENABLED),
      personalized: enabled(env.EXPLORE_PERSONALIZED_ENABLED),
      newWorks: enabled(env.EXPLORE_NEW_WORKS_ENABLED, true),
      advancedMetadata: enabled(env.EXPLORE_ADVANCED_METADATA_ENABLED),
    },
    diversity: { minGenres: 3, minWorksPerGenre: 4, minGenreShare: .12, maxPerAuthor: 2, maxPerGenre: 4 },
    signals: {
      weights: { reading: 1.5, completion: 3, saved: 3, listed: 2.5, liked: 2, commented: .25 },
      minWorks: Math.ceil(number(env.EXPLORE_PERSONALIZED_MIN_WORKS, 3)),
      minWeight: number(env.EXPLORE_PERSONALIZED_MIN_WEIGHT, 5),
      halfLifeDays: number(env.EXPLORE_SIGNAL_HALF_LIFE_DAYS, 120),
      maxSourceRecords: 80,
      maxWorkWeight: 5,
    },
  };
}

export function catalogPresentation(availableCount, genres, policy = explorePolicy()) {
  const { thresholds, diversity, features } = policy;
  const stage = availableCount >= thresholds.advanced ? "advanced"
    : availableCount >= thresholds.recommendations ? "recommendations"
    : availableCount >= thresholds.collections ? "collections"
    : availableCount >= thresholds.browse ? "browse" : "small";
  const diverseGenres = genres.filter(genre =>
    genre.count >= diversity.minWorksPerGenre && genre.count / availableCount >= diversity.minGenreShare);
  return {
    availableCount,
    genres,
    stage,
    showFilters: availableCount >= thresholds.browse,
    features: {
      list: features.list,
      collections: features.collections && availableCount >= thresholds.collections && diverseGenres.length >= diversity.minGenres,
      newWorks: features.newWorks && availableCount >= thresholds.browse,
      advancedMetadata: features.advancedMetadata && stage === "advanced" && diverseGenres.length >= diversity.minGenres,
    },
  };
}
