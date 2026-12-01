import SwiftUI

/// 首次启动 / 切换服务器时用的地址输入页
struct SetupView: View {
    var onSave: (String) -> Void
    var initial: String = ""

    @State private var text: String = ""
    @FocusState private var focused: Bool

    private let presets: [(String, String)] = [
        ("本机 8000（同一台电脑）", "http://127.0.0.1:8000"),
        ("局域网常见段", "http://192.168.1.100:8000"),
        ("自定义 VPS", "https://st.example.com")
    ]

    var body: some View {
        NavigationView {
            Form {
                Section(header: Text("服务器地址")) {
                    TextField("http://192.168.x.x:8000", text: $text)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled(true)
                        .focused($focused)
                }

                Section(header: Text("常用"), footer: Text("手机上运行的是 SillyTavern 的网页界面，服务端（含模型网关）跑在电脑或服务器上。手机连不上时先确认：同一 Wi-Fi、电脑没休眠、防火墙放行 8000。")) {
                    ForEach(presets, id: \.1) { item in
                        Button {
                            text = item.1
                        } label: {
                            HStack {
                                Text(item.0)
                                Spacer()
                                Text(item.1).foregroundColor(.secondary).font(.footnote)
                            }
                        }
                    }
                }

                Section {
                    Button {
                        let cleaned = normalize(text)
                        if !cleaned.isEmpty { onSave(cleaned) }
                    } label: {
                        HStack {
                            Spacer()
                            Text("进入").bold()
                            Spacer()
                        }
                    }
                    .disabled(normalize(text).isEmpty)
                }
            }
            .navigationTitle("SillyTavern Pocket")
            .onAppear {
                text = initial
                focused = initial.isEmpty
            }
        }
        .navigationViewStyle(.stack)
    }

    /// 补协议、去尾部斜杠、去掉误加的空格
    private func normalize(_ raw: String) -> String {
        var s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty else { return "" }
        if !s.lowercased().hasPrefix("http://") && !s.lowercased().hasPrefix("https://") {
            s = "http://" + s
        }
        while s.hasSuffix("/") { s.removeLast() }
        return s
    }
}
