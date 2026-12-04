#!/usr/bin/env python3
"""把 AlbumAuthPlugin 注册进 MainActivity，并放开横竖屏。

在 CI 里由 npx cap add android 生成的工程上执行；本地也能直接跑，用来验证脚本本身。
任何一步找不到目标文件都会打印原因并以非 0 退出，避免静默产出一个没有登录能力的包。
"""
import glob
import os
import re
import sys

APP_ID = "com.teyvat.album"
PKG_DIR = "android/app/src/main/java/" + APP_ID.replace(".", "/")
MANIFEST = "android/app/src/main/AndroidManifest.xml"

JAVA_BODY = """package {pkg};

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {{
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {{
        registerPlugin(AlbumAuthPlugin.class);
        super.onCreate(savedInstanceState);
    }}
}}
"""


def register_plugin() -> int:
    if not os.path.isdir(PKG_DIR):
        print("缺少目录:", PKG_DIR)
        return 1

    plugin_src = "native/android/AlbumAuthPlugin.java"
    if not os.path.isfile(plugin_src):
        print("缺少插件源码:", plugin_src)
        return 1

    dst = os.path.join(PKG_DIR, "AlbumAuthPlugin.java")
    with open(plugin_src, encoding="utf-8") as f:
        code = f.read()
    with open(dst, "w", encoding="utf-8") as f:
        f.write(code)
    print("已复制插件 ->", dst)

    cands = glob.glob(os.path.join(PKG_DIR, "MainActivity.*"))
    if not cands:
        p = os.path.join(PKG_DIR, "MainActivity.java")
        with open(p, "w", encoding="utf-8") as f:
            f.write(JAVA_BODY.format(pkg=APP_ID))
        print("已生成 MainActivity.java")
        return 0

    p = cands[0]
    with open(p, encoding="utf-8") as f:
        src = f.read()

    if "AlbumAuthPlugin" in src:
        print("已注册过，跳过:", p)
        return 0

    if p.endswith(".kt"):
        if "super.onCreate(savedInstanceState)" not in src:
            print("Kotlin MainActivity 结构不符，找不到 onCreate:", p)
            return 1
        src = src.replace(
            "super.onCreate(savedInstanceState)",
            "registerPlugin(AlbumAuthPlugin::class.java)\n        super.onCreate(savedInstanceState)",
            1,
        )
    elif "super.onCreate(savedInstanceState);" in src:
        src = src.replace(
            "super.onCreate(savedInstanceState);",
            "registerPlugin(AlbumAuthPlugin.class);\n        super.onCreate(savedInstanceState);",
            1,
        )
    elif "public class MainActivity extends BridgeActivity {}" in src:
        with open(p, "w", encoding="utf-8") as f:
            f.write(JAVA_BODY.format(pkg=APP_ID))
        print("已重写空壳 MainActivity ->", p)
        return 0
    else:
        print("MainActivity 结构不符，找不到注入点:", p)
        return 1

    with open(p, "w", encoding="utf-8") as f:
        f.write(src)
    print("已注册插件 ->", p)
    return 0


def free_orientation() -> int:
    if not os.path.isfile(MANIFEST):
        print("缺少 Manifest:", MANIFEST)
        return 1
    with open(MANIFEST, encoding="utf-8") as f:
        s = f.read()
    before = s

    # Capacitor 模板默认锁竖屏，改成不指定，交给系统与前端 screenOrientation 插件
    s = s.replace('android:screenOrientation="portrait"', 'android:screenOrientation="unspecified"')

    # configChanges 只接受窗口配置项。screenOrientation 是 activity 属性，
    # 误写进 configChanges 会让 AAPT 报 "incompatible with attribute configChanges"
    # （v4 构建就是这么挂的），这里统一剔除。
    def clean(m):
        flags = [f.strip() for f in m.group(1).split("|") if f.strip()]
        flags = [f for f in flags if f != "screenOrientation"]
        return 'android:configChanges="%s"' % "|".join(flags)

    s = re.sub(r'android:configChanges="([^"]*)"', clean, s)

    # 保存到相册：API 28 及以下需要写外部存储；29+ 走 MediaStore 分区存储，无需权限
    if "WRITE_EXTERNAL_STORAGE" not in s and "<application" in s:
        s = s.replace(
            "<application",
            '<uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" '
            'android:maxSdkVersion="28" />\n    <application',
            1,
        )
        print("Manifest 已补充相册写入权限")

    if s != before:
        with open(MANIFEST, "w", encoding="utf-8") as f:
            f.write(s)
        print("Manifest 已改为可横竖屏")
    else:
        print("Manifest 无需改动（模板可能已放开横竖屏）")
    return 0


if __name__ == "__main__":
    rc = register_plugin()
    rc = free_orientation() or rc
    sys.exit(rc)
