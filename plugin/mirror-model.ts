export const model = {
  id: 'mirror',
  displayName: 'Droidspace',
  description: 'Shared conversation viewer',
  supportedReasoningEfforts: [
    { reasoningEffort: 'low' as const, description: 'No inference' },
  ],
  defaultReasoningEffort: 'low' as const,
  isDefault: true,
}
