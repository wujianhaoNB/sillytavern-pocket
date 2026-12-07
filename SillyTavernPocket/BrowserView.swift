import SwiftUI
import WebKit

/// 主界面：加载本地酒馆，并注入手机版 CSS / JS
struct BrowserView: View {
    @ObservedObject var engine: EngineController

    @State private var progress: Double = 0
    @State private var isLoading = false
    @State private var canBack = false
    @State private var canForward = false
    @State private var toolbarHidden = false

    @StateObject private var bridge = PocketBridge()

    private var homeURL: URL { URL(string: "http://127.0.0.1:\(engine.port)/")! }

    var body: some View {
        VStack(spacing: 0) {
            if isLoading && progress < 1 {
                ProgressView(value: progress)
                    .progressViewStyle(.linear)
                    .tint(Color(red: 0.91, green: 0.73, blue: 0.43))
                    .frame(height: 2)
            }

            PocketWebView(
                homeURL: homeURL,
                bridge: bridge,
                onProgress: { progress = $0 },
                onState: { back, fwd, load in
                    canBack = back
                    canForward = fwd
                    isLoading = load
                }
            )

            if !toolbarHidden {
                toolbar
            }
        }
        .background(Color.black)
        .ignoresSafeArea(edges: .bottom)
        .onAppear { bridge.webView?.load(URLRequest(url: homeURL)) }
    }

    private var toolbar: some View {
        HStack(spacing: 24) {
            Button { bridge.webView?.goBack() } label: {
                Image(systemName: "chevron.backward")
            }
            .disabled(!canBack)

            Button { bridge.webView?.goForward() } label: {
                Image(systemName: "chevron.forward")
            }
            .disabled(!canForward)

            Button { bridge.webView?.reload() } label: {
                Image(systemName: "arrow.clockwise")
            }

            Button {
                toolbarHidden = true
            } label: {
                Image(systemName: "rectangle.compress.vertical")
            }
        }
        .font(.system(size: 18, weight: .medium))
        .foregroundColor(.white.opacity(0.85))
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity)
        .background(Color(red: 0.11, green: 0.10, blue: 0.14))
    }
}

final class PocketBridge: ObservableObject {
    weak var webView: WKWebView?
}

struct PocketWebView: UIViewRepresentable {
    let homeURL: URL
    let bridge: PocketBridge
    var onProgress: (Double) -> Void
    var onState: (Bool, Bool, Bool) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> WKWebView {
        let userContent = WKUserContentController()

        // 1) 手机版 viewport
        let viewportJS = """
        (function(){
          var m = document.querySelector('meta[name=viewport]');
          if (!m) { m = document.createElement('meta'); m.name = 'viewport'; document.head.appendChild(m); }
          m.content = 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover';
        })();
        """

        // 2) 注入手机版样式（从包内读取，避免转义地狱）
        let css = Self.loadCSS()
        let cssJS = """
        (function(){
          if (document.getElementById('pocket-mobile-css')) return;
          var s = document.createElement('style');
          s.id = 'pocket-mobile-css';
          s.textContent = \(Self.jsString(css));
          document.head.appendChild(s);
        })();
        """

        // 3) 交互适配脚本
        let extraJS = Self.loadJS()

        userContent.addUserScript(WKUserScript(source: viewportJS, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        userContent.addUserScript(WKUserScript(source: cssJS, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        if !extraJS.isEmpty {
            userContent.addUserScript(WKUserScript(source: extraJS, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        }

        let config = WKWebViewConfiguration()
        config.userContentController = userContent
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        config.applicationNameForUserAgent = "SillyTavernPocket/2.0"

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.allowsBackForwardNavigationGestures = true
        webView.scrollView.keyboardDismissMode = .interactive
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.isOpaque = false
        webView.backgroundColor = .black

        context.coordinator.observe(webView)
        bridge.webView = webView
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    // MARK: - 资源

    static func loadCSS() -> String {
        guard let p = Bundle.main.path(forResource: "pocket-mobile", ofType: "css", inDirectory: "nodejs-project/mobile") else { return "" }
        return (try? String(contentsOfFile: p, encoding: .utf8)) ?? ""
    }

    static func loadJS() -> String {
        guard let p = Bundle.main.path(forResource: "pocket-mobile", ofType: "js", inDirectory: "nodejs-project/mobile") else { return "" }
        return (try? String(contentsOfFile: p, encoding: .utf8)) ?? ""
    }

    /// 把任意字符串转成 JS 字面量（处理换行、引号、反斜杠）
    static func jsString(_ s: String) -> String {
        var out = s
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "\"", with: "\\\"")
            .replacingOccurrences(of: "\n", with: "\\n")
            .replacingOccurrences(of: "\r", with: "\\r")
            .replacingOccurrences(of: "</", with: "<\\/")
        out = "\"\(out)\""
        return out
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        var parent: PocketWebView
        private var obs: [NSKeyValueObservation] = []

        init(_ parent: PocketWebView) { self.parent = parent }

        func observe(_ webView: WKWebView) {
            obs.append(webView.observe(\.estimatedProgress, options: [.new]) { [weak self] wv, _ in
                self?.parent.onProgress(wv.estimatedProgress)
            })
            for key in [\WKWebView.canGoBack, \WKWebView.canGoForward, \WKWebView.isLoading] {
                obs.append(webView.observe(key, options: [.new]) { [weak self] wv, _ in
                    self?.parent.onState(wv.canGoBack, wv.canGoForward, wv.isLoading)
                })
            }
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            parent.onProgress(1)
        }

        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                     for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if navigationAction.targetFrame == nil { webView.load(navigationAction.request) }
            return nil
        }
    }
}
