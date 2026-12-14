(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.SmDocsSearch = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SEARCH_FIELDS = [
    'qualifiedName',
    'name',
    'aliases',
    'parentPage',
    'signature',
    'summary',
    'types',
  ];

  const normalizeIdentifier = (value) => value
    .trim()
    .replace(/\s*\([^)]*\)\s*$/, '')
    .toLocaleLowerCase();

  const identifierWords = (value) => value
    .replace(/[._:]/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLocaleLowerCase()
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  const everyWordMatches = (queryWords, words) => (
    queryWords.length > 0 && queryWords.every((word) => words.includes(word))
  );

  const identifierKey = (normalized) => normalized.replace(/[^a-z0-9]+/g, '');

  const prepareRecord = (record) => {
    const qualified = normalizeIdentifier(record.qualifiedName);
    const name = normalizeIdentifier(record.name);
    const aliases = record.aliases ? record.aliases.split('\n') : [];
    return {
      qualified,
      name,
      normalizedAliases: aliases.map(normalizeIdentifier),
      nameKey: identifierKey(name),
      qualifiedKey: identifierKey(qualified),
      nameWords: identifierWords(record.name),
      identifierWords: identifierWords([record.qualifiedName, ...aliases].join(' ')),
      proseWords: identifierWords(`${record.signature} ${record.summary} ${record.types}`),
    };
  };

  const prepareQuery = (query) => {
    const normalized = normalizeIdentifier(query);
    return {
      normalized,
      queryKey: identifierKey(normalized),
      queryWords: identifierWords(query),
      queryHasPath: /[._:]/.test(normalized),
    };
  };

  const directFuzzyDistance = (left, right) => {
    if (left.length < 4 || !right) return null;
    const maximum = Math.max(1, Math.floor(left.length * 0.25));
    if (Math.abs(left.length - right.length) > maximum) return null;

    // Adjacent transpositions only need the previous two rows.
    let older = new Array(right.length + 1);
    let previous = new Array(right.length + 1);
    let current = new Array(right.length + 1);
    for (let i = 0; i <= right.length; i += 1) previous[i] = i;
    for (let row = 1; row <= left.length; row += 1) {
      current[0] = row;
      let minimum = row;
      for (let column = 1; column <= right.length; column += 1) {
        const cost = left[row - 1] === right[column - 1] ? 0 : 1;
        current[column] = Math.min(
          previous[column] + 1,
          current[column - 1] + 1,
          previous[column - 1] + cost,
        );
        if (row > 1 && column > 1
            && left[row - 1] === right[column - 2]
            && left[row - 2] === right[column - 1]) {
          current[column] = Math.min(current[column], older[column - 2] + 1);
        }
        minimum = Math.min(minimum, current[column]);
      }
      if (minimum > maximum) return null;
      [older, previous, current] = [previous, current, older];
    }
    return previous[right.length] <= maximum ? previous[right.length] : null;
  };

  const matchRank = (record, query) => {
    const { normalized, queryKey, queryWords, queryHasPath } = query;
    const { qualified, name, normalizedAliases, nameKey, qualifiedKey, nameWords } = record;
    const defaultRank = { completion: Number.MAX_SAFE_INTEGER, distance: Number.MAX_SAFE_INTEGER };

    if (qualified === normalized) return { ...defaultRank, tier: 0 };
    if (name === normalized) return { ...defaultRank, tier: 1 };
    if (normalizedAliases.includes(normalized)) return { ...defaultRank, tier: 2 };

    if (queryKey.length >= 3 && nameKey.startsWith(queryKey)) {
      return { ...defaultRank, tier: 3, completion: nameKey.length - queryKey.length };
    }
    if (queryHasPath && queryKey.length >= 3 && qualifiedKey.startsWith(queryKey)) {
      return { ...defaultRank, tier: 3, completion: qualifiedKey.length - queryKey.length };
    }

    const distance = directFuzzyDistance(queryKey, nameKey);
    if (distance !== null) return { ...defaultRank, tier: 4, distance };

    if (queryWords.length === 1
        && nameWords.some((word) => word.startsWith(queryWords[0]))) {
      return {
        ...defaultRank,
        tier: 5,
        completion: nameKey.length - queryWords[0].length,
      };
    }
    if (everyWordMatches(queryWords, nameWords)) return { ...defaultRank, tier: 5 };

    if ((queryKey.length >= 3 && qualifiedKey.startsWith(queryKey))
        || everyWordMatches(queryWords, record.identifierWords)) {
      return {
        ...defaultRank,
        tier: 6,
        completion: qualifiedKey.startsWith(queryKey)
          ? qualifiedKey.length - queryKey.length
          : defaultRank.completion,
      };
    }

    if (everyWordMatches(queryWords, record.proseWords)) return { ...defaultRank, tier: 7 };
    return { ...defaultRank, tier: 8 };
  };

  const matchTier = (record, query) => matchRank(prepareRecord(record), prepareQuery(query)).tier;

  const create = (records, MiniSearch) => {
    const engine = new MiniSearch({
      fields: SEARCH_FIELDS,
      searchOptions: {
        boost: {
          qualifiedName: 12,
          name: 10,
          aliases: 8,
          parentPage: 4,
          signature: 3,
          summary: 1.5,
          types: 1,
        },
      },
    });
    engine.addAll(records);
    return {
      engine,
      records,
      prepared: records.map(prepareRecord),
      recordsById: new Map(records.map((record) => [record.id, record])),
    };
  };

  const search = (state, query, options = {}) => {
    const environment = options.environment || 'All';
    const currentEnvironment = options.currentEnvironment || 'All';
    const miniResults = state.engine.search(query, {
      combineWith: 'AND',
      prefix: (term) => term.length >= 3,
      fuzzy: (term) => term.length >= 4 ? 0.25 : false,
    });
    const candidates = new Map();

    miniResults.forEach((result) => {
      const record = state.recordsById.get(result.id);
      if (record) candidates.set(result.id, { ...record, score: result.score });
    });

    const preparedQuery = prepareQuery(query);
    state.records.forEach((record, index) => {
      const rank = matchRank(state.prepared[index], preparedQuery);
      const candidate = candidates.get(record.id);
      if (candidate) Object.assign(candidate, rank);
      else if (rank.tier <= 7) candidates.set(record.id, { ...record, ...rank, score: 0 });
    });

    const ranked = [...candidates.values()].map((record) => ({
      ...record,
      contextBoost: currentEnvironment !== 'All'
        && record.environment === currentEnvironment ? 0.1 : 0,
    })).filter((record) => environment === 'All' || record.environment === environment)
      .sort((left, right) => (
        left.tier - right.tier
        || left.distance - right.distance
        || left.completion - right.completion
        || (right.score + right.contextBoost) - (left.score + left.contextBoost)
        || left.qualifiedName.localeCompare(right.qualifiedName)
      ));

    const groups = new Map();
    const results = [];
    ranked.forEach((record) => {
      const group = `${record.environment}\n${record.kind}\n${record.qualifiedName}`;
      const existing = groups.get(group);
      if (existing) {
        existing.overloadCount += 1;
        return;
      }
      record.overloadCount = 1;
      groups.set(group, record);
      results.push(record);
    });

    const suggestions = options.suggestions === false ? [] : state.engine.autoSuggest(query, {
      combineWith: 'AND',
      fuzzy: (term) => term.length >= 4 ? 0.25 : false,
    }).slice(0, 3).map((item) => item.suggestion);

    return { results, suggestions };
  };

  return {
    create,
    identifierWords,
    matchTier,
    normalizeIdentifier,
    search,
  };
});
