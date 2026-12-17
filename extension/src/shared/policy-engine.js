export function resolveEventAction(eventType, targetKind, settings, urlPolicy = null) {
  const override = urlPolicy?.perEventOverrides?.[eventType];
  const baseAction =
    override ??
    settings?.eventRules?.[eventType] ??
    settings?.defaultAction ??
    'ask';

  if (
    eventType === 'blur' &&
    !override &&
    settings?.blurScope !== 'all' &&
    targetKind !== 'window' &&
    targetKind !== 'document'
  ) {
    return 'allow';
  }

  return baseAction;
}
