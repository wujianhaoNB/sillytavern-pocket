import SwiftUI

@main
struct SillyTavernPocketApp: App {
    @StateObject private var engine = EngineController()

    var body: some Scene {
        WindowGroup {
            Group {
                if engine.phase == .running {
                    BrowserView(engine: engine)
                } else {
                    LauncherView(engine: engine)
                }
            }
            .preferredColorScheme(.dark)
            .onAppear { engine.prepare() }
        }
    }
}
