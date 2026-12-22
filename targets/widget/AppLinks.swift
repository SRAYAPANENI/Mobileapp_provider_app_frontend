// This app's own links, for a tap on a card (expo-router deep links).
// The one file that differs between the two apps' widgets.
enum AppLinks {
  /// app.json's "scheme".
  static let scheme = "skofyserviceproviderapp"

  /// The job they're doing: its Service Room.
  static func jobRoute(_ jobId: String) -> String { "/service-room?jobId=\(jobId)" }
}
