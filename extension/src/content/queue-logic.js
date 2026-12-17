(() => {
  'use strict';

  const AGGREGATE_THRESHOLD = 5;

  function createQueueState() {
    let cards = [];
    let activeIndex = 0;

    function targetCompositeKey(item) {
      return `${item.frameId ?? 0}::${item.targetKey}`;
    }

    function enqueue(item) {
      const frameId = item.frameId ?? 0;
      const tKey = targetCompositeKey(item);

      // 1. Check if this eventType is already aggregated into a group card
      const groupCard = cards.find((c) => c.isGroup && c.eventType === item.eventType);
      if (groupCard) {
        groupCard.records.push({ ...item, frameId });
        groupCard.count = groupCard.records.length;
        groupCard.targetKeys.add(tKey);
        groupCard.targetCount = groupCard.targetKeys.size;
        return { cards: getCards(), activeIndex };
      }

      // 2. Check for exact (frameId, eventType, targetKey) deduplication
      const exactCard = cards.find(
        (c) => !c.isGroup && c.eventType === item.eventType && c.compositeTargetKey === tKey
      );
      if (exactCard) {
        exactCard.records.push({ ...item, frameId });
        exactCard.count = exactCard.records.length;
        return { cards: getCards(), activeIndex };
      }

      // 3. Add new single card
      const newCard = {
        cardId: `card-${item.eventType}-${tKey}`,
        isGroup: false,
        eventType: item.eventType,
        compositeTargetKey: tKey,
        frameId,
        frameOrigin: item.frameOrigin || '',
        method: item.method || 'addEventListener',
        targetKind: item.targetKind || 'element',
        targetLabel: item.targetLabel || '<element>',
        targetKey: item.targetKey,
        rect: item.rect || null,
        isVisible: Boolean(item.isVisible),
        callsite: item.callsite || '',
        count: 1,
        targetCount: 1,
        targetKeys: new Set([tKey]),
        records: [{ ...item, frameId }],
      };
      cards.push(newCard);

      // 4. Collapse into group card if distinct targets for this eventType exceed AGGREGATE_THRESHOLD
      const sameTypeCards = cards.filter((c) => !c.isGroup && c.eventType === item.eventType);
      if (sameTypeCards.length > AGGREGATE_THRESHOLD) {
        const firstIdx = cards.findIndex((c) => !c.isGroup && c.eventType === item.eventType);
        const allRecords = [];
        const allTargets = new Set();
        for (const c of sameTypeCards) {
          for (const r of c.records) allRecords.push(r);
          for (const tk of c.targetKeys) allTargets.add(tk);
        }
        const first = sameTypeCards[0];
        const collapsed = {
          cardId: `group-${item.eventType}`,
          isGroup: true,
          eventType: item.eventType,
          compositeTargetKey: null,
          frameId: first.frameId,
          frameOrigin: first.frameOrigin,
          method: first.method,
          targetKind: first.targetKind,
          targetLabel: first.targetLabel,
          targetKey: first.targetKey,
          rect: first.rect,
          isVisible: first.isVisible,
          callsite: first.callsite,
          count: allRecords.length,
          targetCount: allTargets.size,
          targetKeys: allTargets,
          records: allRecords,
        };
        cards = cards.filter((c) => c.eventType !== item.eventType);
        cards.splice(Math.min(firstIdx, cards.length), 0, collapsed);
        activeIndex = Math.min(activeIndex, Math.max(0, cards.length - 1));
      }

      return { cards: getCards(), activeIndex };
    }

    function getCards() {
      return cards.map((c) => ({
        cardId: c.cardId,
        isGroup: c.isGroup,
        eventType: c.eventType,
        frameId: c.frameId,
        frameOrigin: c.frameOrigin,
        method: c.method,
        targetKind: c.targetKind,
        targetLabel: c.targetLabel,
        targetKey: c.targetKey,
        rect: c.rect,
        isVisible: c.isVisible,
        callsite: c.callsite,
        count: c.count,
        targetCount: c.targetCount,
        records: c.records.slice(),
      }));
    }

    function resolveCard(cardId, decision, scope = 'once') {
      const target = cards.find((c) => c.cardId === cardId);
      if (!target) {
        return {
          resolvedRecords: [],
          eventType: null,
          decision,
          scope,
          remainingCount: cards.length,
        };
      }

      const eventType = target.eventType;
      const resolvedRecords = [];

      if (scope === 'url' || scope === 'global') {
        const remaining = [];
        for (const c of cards) {
          if (c.eventType === eventType) {
            for (const r of c.records) resolvedRecords.push({ id: r.id, frameId: r.frameId });
          } else {
            remaining.push(c);
          }
        }
        cards = remaining;
      } else {
        for (const r of target.records) resolvedRecords.push({ id: r.id, frameId: r.frameId });
        cards = cards.filter((c) => c.cardId !== cardId);
      }

      activeIndex = Math.min(activeIndex, Math.max(0, cards.length - 1));
      return {
        resolvedRecords,
        eventType,
        decision,
        scope,
        remainingCount: cards.length,
      };
    }

    function resolveAll(decision) {
      const resolvedRecords = [];
      for (const c of cards) {
        for (const r of c.records) resolvedRecords.push({ id: r.id, frameId: r.frameId });
      }
      cards = [];
      activeIndex = 0;
      return { resolvedRecords, remainingCount: 0, decision };
    }

    // IDs are local to a frame. Retain the other members of a merged card.
    function cancelRecord(frameId, id) {
      const card = cards.find((c) => c.records.some((r) => r.frameId === frameId && r.id === id));
      if (!card) return false;
      card.records = card.records.filter((r) => r.frameId !== frameId || r.id !== id);
      if (!card.records.length) {
        cards = cards.filter((c) => c !== card);
        activeIndex = Math.min(activeIndex, Math.max(0, cards.length - 1));
      } else {
        const first = card.records[0];
        card.count = card.records.length;
        card.targetKeys = new Set(card.records.map(targetCompositeKey));
        card.targetCount = card.targetKeys.size;
        card.frameId = first.frameId;
        card.frameOrigin = first.frameOrigin || '';
        card.targetKey = first.targetKey;
        card.targetLabel = first.targetLabel || '<element>';
        card.rect = first.rect || null;
        card.isVisible = Boolean(first.isVisible);
        card.callsite = first.callsite || '';
        card.method = first.method || 'addEventListener';
        card.targetKind = first.targetKind || 'element';
      }
      return true;
    }

    return {
      enqueue,
      getCards,
      resolveCard,
      resolveAll,
      cancelRecord,
    };
  }

  globalThis.__EventGuardQueue = {
    AGGREGATE_THRESHOLD,
    createQueueState,
  };
})();
