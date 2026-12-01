import SwiftUI
import WebKit

/// 主浏览界面：包一层 WKWebView，加工具条与进度条
struct BrowserView: View {
    let urlString: String
    var onChangeServer: () -> Void

    @State private var progress: Double = 0
    @State private var canGoBack = false
    @State private var canGoForward = false
    @State private var isLoading = false

    @StateObject private var bridge = WebBridge()

    var body: some View {
        VStack(spacing: 0) {
            if isLoading && progress < 1.0 {
                ProgressView(value: progress)
                    .progressViewStyle(.linear)
                    .frame(height: 2)
            }

            WebContainer(
                urlString: urlString,
                bridge: bridge,
                onProgress: { progress = $0 },
                onStateChange: { back, forward, loading in
                    canGoBack = back
                    canGoForward = forward
                    isLoading = loading
                }
            )
        }
        .toolbar {
            ToolbarItemGroup(placement: .bottomBar) {
                Button {
                    bridge.webView?.goBack()
                } label: {
                    Image(systemName: "chevron.backward")
                }
                .disabled(!canGoBack)

                Button {
                    bridge.webView?.goForward()
                } label: {
                    Image(systemName: "chevron.forward")
                }
                .disabled(!canGoForward)

                Spacer()

                Button {
                    bridge.webView?.reload()
                } label: {
                    Image(systemName: "arrow.clockwise")
                }

                Button {
                    onChangeServer()
                } label: {
                    Image(systemName: "server.rack")
                }
            }
        }
    }
}

/// 持有 WKWebView 实例，供工具条操作
final class WebBridge: ObservableObject {
    weak var webView: WKWebView?
}

struct WebContainer: UIViewRepresentable {
    let urlString: String
    let bridge: WebBridge
    var onProgress: (Double) -> Void
    var onStateChange: (Bool, Bool, Bool) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(self)
    }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        // 让 WebView 用移动端布局（虽然 ST 主要给桌面用，但至少能正确渲染）
        config.applicationNameForUserAgent = "SillyTavernPocket/1.0"

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.allowsBackForwardNavigationGestures = true
        webView.scrollView.keyboardDismissMode = .interactive
        webView.isOpaque = false
        webView.backgroundColor = .systemBackground

        context.coordinator.observe(webView)
        bridge.webView = webView

        if let url = URL(string: urlString) {
            webView.load(URLRequest(url: url))
        }
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {
        // 地址变化时重新加载
        guard let url = URL(string: urlString) else { return }
        if uiView.url?.absoluteString != url.absoluteString && !context.coordinator.loaded {
            context.coordinator.loaded = true
            uiView.load(URLRequest(url: url))
        }
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        var parent: WebContainer
        var loaded = false
        private var observations: [NSKeyValueObservation] = []

        init(_ parent: WebContainer) {
            self.parent = parent
        }

        func observe(_ webView: WKWebView) {
            observations.append(webView.observe(\.estimatedProgress, options: [.new]) { [weak self] wv, _ in
                self?.parent.onProgress(wv.estimatedProgress)
            })
            observations.append(webView.observe(\.canGoBack, options: [.new]) { [weak self] wv, _ in
                self?.parent.onStateChange(wv.canGoBack, wv.canGoForward, wv.isLoading)
            })
            observations.append(webView.observe(\.canGoForward, options: [.new]) { [weak self] wv, _ in
                self?.parent.onStateChange(wv.canGoBack, wv.canGoForward, wv.isLoading)
            })
            observations.append(webView.observe(\.isLoading, options: [.new]) { [weak self] wv, _ in
                self?.parent.onStateChange(wv.canGoBack, wv.canGoForward, wv.isLoading)
            })
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            parent.onProgress(1.0)
            parent.onStateChange(webView.canGoBack, webView.canGoForward, false)
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            parent.onStateChange(webView.canGoBack, webView.canGoForward, false)
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            parent.onStateChange(webView.canGoBack, webView.canGoForward, false)
        }

        /// 支持 target="_blank" 之类的新窗口请求：直接在当前 WebView 打开
        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                     for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if navigationAction.targetFrame == nil {
                webView.load(navigationAction.request)
            }
            return nil
        }
    }
}
