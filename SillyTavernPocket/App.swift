import SwiftUI

@main
struct SillyTavernPocketApp: App {
    var body: some Scene {
        WindowGroup {
            RootView()
        }
    }
}

struct RootView: View {
    @AppStorage("serverURL") private var serverURL: String = ""
    @State private var showSetup: Bool = false

    var body: some View {
        ZStack {
            if serverURL.isEmpty || showSetup {
                SetupView(onSave: { url in
                    serverURL = url
                    showSetup = false
                }, initial: serverURL)
            } else {
                BrowserView(urlString: serverURL, onChangeServer: { showSetup = true })
            }
        }
        .onAppear {
            if serverURL.isEmpty { showSetup = true }
        }
    }
}
