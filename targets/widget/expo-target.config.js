/**
 * The lock-screen cards (Live Activities, docs/NOTIFICATIONS_DESIGN.md):
 * Rez's countdowns and the job they're doing. Built by @bacons/apple-targets.
 * @type {import('@bacons/apple-targets/app.plugin').ConfigFunction}
 */
module.exports = () => ({
  type: 'widget',
  name: 'DodorezWidgets',
  displayName: 'Dodorez Pro',
  // Live Activities need 16.1; their own buttons, 17 (checked in the code).
  deploymentTarget: '16.2',
  frameworks: ['SwiftUI', 'WidgetKit', 'ActivityKit', 'AppIntents'],
  colors: {
    $accent: '#FFCE48',
    $widgetBackground: '#1C1C1E',
  },
});
