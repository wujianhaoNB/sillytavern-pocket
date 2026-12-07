import SwiftUI

/// 引导页：填 Key → 复制资源 → 起引擎 → 看日志
struct LauncherView: View {
    @ObservedObject var engine: EngineController
    @State private var key: String = ""
    @State private var showLogs = false

    var body: some View {
        NavigationView {
            ZStack {
                LinearGradient(colors: [Color(red: 0.11, green: 0.10, blue: 0.15),
                                        Color(red: 0.24, green: 0.15, blue: 0.30)],
                               startPoint: .top, endPoint: .bottom)
                    .ignoresSafeArea()

                ScrollView {
                    VStack(spacing: 20) {
                        header

                        switch engine.phase {
                        case .needsKey, .idle:
                            keySection
                        case .copying(let p):
                            progressSection(p)
                        case .starting:
                            startingSection
                        case .running:
                            Text("已启动").foregroundColor(.green)
                        case .failed(let msg):
                            failedSection(msg)
                        }

                        logSection
                    }
                    .padding(20)
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    Text("酒馆口袋版").font(.headline).foregroundColor(.white)
                }
            }
            .onReceive(NotificationCenter.default.publisher(for: .pocketNodeLog)) { _ in }
            .onAppear(perform: syncLogs)
        }
        .navigationViewStyle(.stack)
    }

    private var header: some View {
        VStack(spacing: 8) {
            Image(systemName: "wineglass")
                .font(.system(size: 44, weight: .semibold))
                .foregroundColor(Color(red: 0.91, green: 0.73, blue: 0.43))
            Text("整套酒馆跑在手机上")
                .font(.title3.bold())
                .foregroundColor(.white)
            Text("内置 Node 运行时，界面走本地 127.0.0.1:8000，不外接电脑。")
                .font(.footnote)
                .multilineTextAlignment(.center)
                .foregroundColor(.white.opacity(0.65))
        }
        .padding(.top, 12)
    }

    private var keySection: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("DeepSeek API Key").font(.subheadline).foregroundColor(.white.opacity(0.8))
            SecureField("sk-...", text: $key)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled(true)
                .padding(12)
                .background(Color.white.opacity(0.08))
                .cornerRadius(10)
                .foregroundColor(.white)

            Text("只存在本机 Documents/gateway-config.json，模型固定 deepseek-flash，思考参数强制剔除。")
                .font(.caption2)
                .foregroundColor(.white.opacity(0.5))

            Button {
                engine.saveKey(key)
            } label: {
                HStack {
                    Spacer()
                    Text("开始安装并启动").bold()
                    Spacer()
                }
                .padding(.vertical, 14)
                .background(Color(red: 0.91, green: 0.73, blue: 0.43))
                .foregroundColor(Color(red: 0.12, green: 0.10, blue: 0.14))
                .cornerRadius(12)
            }
            .disabled(key.trimmingCharacters(in: .whitespaces).isEmpty)
        }
        .padding(16)
        .background(Color.white.opacity(0.05))
        .cornerRadius(16)
    }

    private func progressSection(_ p: Double) -> some View {
        VStack(spacing: 12) {
            Text("首次启动：释放酒馆文件").font(.subheadline).foregroundColor(.white)
            ProgressView(value: p)
                .tint(Color(red: 0.91, green: 0.73, blue: 0.43))
            Text("\(Int(p * 100))%  ·  约需 30～90 秒")
                .font(.caption)
                .foregroundColor(.white.opacity(0.6))
        }
        .padding(16)
        .background(Color.white.opacity(0.05))
        .cornerRadius(16)
    }

    private var startingSection: some View {
        VStack(spacing: 12) {
            ProgressView().tint(.white)
            Text("引擎启动中…").font(.subheadline).foregroundColor(.white)
            Text("先起网关 8100，再起酒馆 8000")
                .font(.caption)
                .foregroundColor(.white.opacity(0.6))
        }
        .padding(16)
        .frame(maxWidth: .infinity)
        .background(Color.white.opacity(0.05))
        .cornerRadius(16)
    }

    private func failedSection(_ msg: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("启动失败").font(.subheadline.bold()).foregroundColor(.red)
            Text(msg).font(.caption).foregroundColor(.white.opacity(0.8))
            Text("展开下面的日志看最后几行 error。").font(.caption2).foregroundColor(.white.opacity(0.5))
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.red.opacity(0.12))
        .cornerRadius(16)
    }

    private var logSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button {
                showLogs.toggle()
            } label: {
                HStack {
                    Text("引擎日志").font(.subheadline).foregroundColor(.white.opacity(0.85))
                    Spacer()
                    Image(systemName: showLogs ? "chevron.up" : "chevron.down")
                        .foregroundColor(.white.opacity(0.5))
                }
            }
            if showLogs {
                ScrollView {
                    Text(engine.logs.isEmpty ? "（暂无输出）" : engine.logs)
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundColor(.white.opacity(0.75))
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .frame(height: 260)
                .padding(10)
                .background(Color.black.opacity(0.35))
                .cornerRadius(10)
            }
        }
        .padding(16)
        .background(Color.white.opacity(0.05))
        .cornerRadius(16)
    }

    private func syncLogs() {
        // 日志由 EngineController 持续追加，这里只需要触发首帧
    }
}
