#!/usr/bin/env python3
"""把 AlbumAuthPlugin 并进 AppDelegate.swift。

为什么不直接拷 .swift 进 ios/App/App/：Xcode 的 target 由 project.pbxproj 决定，
新丢进去的文件不会被编译。AppDelegate.swift 本来就在 target 里，把插件类追加进去
最省事；注册则用 didBecomeActive 通知，等 bridge 起来后调 registerPluginInstance。
"""
import os
import sys

PLUGIN = "native/ios/AlbumAuthPlugin.swift"
TARGET = "ios/App/App/AppDelegate.swift"

BOOT = '''
    // --- AlbumAuth：CI 注入的本地插件注册 ---
    // 必须在 WebView 首次加载之前完成注册，否则 JS 侧看不到插件。
    // 这里按多个时间点尝试，第一次成功即返回（install 内部有 registered 守卫）。
    for delay in [0.02, 0.25, 1.0] {
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
            AlbumAuthPlugin.install()
        }
    }
    NotificationCenter.default.addObserver(
        forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main
    ) { _ in
        AlbumAuthPlugin.install()
    }
'''

ANCHOR = "        // Override point for customization after application launch."


def main() -> int:
    for p in (PLUGIN, TARGET):
        if not os.path.isfile(p):
            print("缺少文件:", p)
            return 1

    with open(PLUGIN, encoding="utf-8") as f:
        plugin = f.read()
    # 并进别的文件后，import 只能出现在文件首部，先剥掉
    plugin = "\n".join(l for l in plugin.splitlines() if not l.startswith("import "))

    with open(TARGET, encoding="utf-8") as f:
        src = f.read()

    if "AlbumAuthPlugin" in src:
        print("已注入过，跳过")
        return 0

    if "import Capacitor" not in src:
        print("AppDelegate 里找不到 import Capacitor，模板可能变了")
        return 1

    # 插件源码里的 import 会被整体剥掉（同一文件只能有一个 import 区），
    # 所以这里要把它依赖的框架补回 AppDelegate 顶部。
    # Photos 用于 saveImage 写相册，UIKit 用于 UIImage 解码，
    # QuartzCore 提供 CAFrameRateRange（ProMotion 120Hz）。
    needed = [i for i in ("import WebKit", "import Photos", "import UIKit", "import QuartzCore") if i not in src]
    if needed:
        src = src.replace("import Capacitor", "import Capacitor\n" + "\n".join(needed), 1)

    if ANCHOR not in src:
        print("AppDelegate 里找不到注入锚点，模板可能变了")
        return 1
    src = src.replace(ANCHOR, ANCHOR + BOOT, 1)

    src = src + "\n\n" + plugin

    with open(TARGET, "w", encoding="utf-8") as f:
        f.write(src)
    print("已注入插件，共", len(plugin), "字节")
    return 0


if __name__ == "__main__":
    sys.exit(main())
