# -*- coding: utf-8 -*-
"""
睡眠改善教练 - 安卓图标生成脚本
复刻 icon.svg 的睡眠主题设计，生成：
  1. 启动图标 ic_launcher.png / ic_launcher_round.png（5 种密度）
  2. 自适应图标前景 ic_launcher_foreground.png（透明背景）
  3. 通知栏小图标 ic_stat_sleep.png（白色剪影，纯 alpha 通道）
使用 Pillow 直接绘制，保证各尺寸清晰。
"""
import os
import math
from PIL import Image, ImageDraw, ImageFilter

# ---- 主题配色 ----
BG_TOP = (27, 36, 64)      # #1B2440
BG_BOTTOM = (14, 20, 36)   # #0E1424
MOON = (230, 234, 242)     # #E6EAF2 月亮
STAR = (201, 212, 240)     # #C9D4F0 星星
FACE = (27, 36, 64)        # #1B2440 睡脸(闭眼+嘴)

MIPMAP_SIZES = {
    "mdpi": 48,
    "hdpi": 72,
    "xhdpi": 96,
    "xxhdpi": 144,
    "xxxhdpi": 192,
}

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RES = os.path.join(ROOT, "android", "app", "src", "main", "res")


def draw_moon_icon(size, transparent_bg=False, moon_color=MOON, star_color=STAR,
                   face_color=FACE, with_bg_gradient=True, rounded=None):
    """
    绘制母版图标。
    size: 画布边长
    transparent_bg: 是否透明背景(前景图用)
    with_bg_gradient: 是否画渐变星空背景
    rounded: 圆角半径(None=不裁圆角)
    """
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    S = size / 192.0  # 以 192 为基准缩放

    def pt(x, y):
        return (x * S, y * S)

    # ---- 背景（渐变 + 圆角）----
    if with_bg_gradient:
        # 先画满渐变
        grad = Image.new("RGBA", (size, size))
        gd = ImageDraw.Draw(grad)
        for y in range(size):
            t = y / max(1, size - 1)
            r = int(BG_TOP[0] + (BG_BOTTOM[0] - BG_TOP[0]) * t)
            g = int(BG_TOP[1] + (BG_BOTTOM[1] - BG_TOP[1]) * t)
            b = int(BG_TOP[2] + (BG_BOTTOM[2] - BG_TOP[2]) * t)
            gd.line([(0, y), (size, y)], fill=(r, g, b, 255))
        # 圆角遮罩
        if rounded:
            mask = Image.new("L", (size, size), 0)
            md = ImageDraw.Draw(mask)
            md.rounded_rectangle([0, 0, size - 1, size - 1], radius=rounded, fill=255)
            img.paste(grad, (0, 0), mask)
        else:
            img.paste(grad, (0, 0))
        d = ImageDraw.Draw(img)

    # ---- 星星 ----
    stars = [(40, 38, 2), (66, 26, 1.5), (150, 34, 2), (172, 58, 1.5),
             (30, 70, 1.5), (158, 20, 1.5), (120, 22, 1.5)]
    for (sx, sy, sr) in stars:
        cx, cy = pt(sx, sy)
        r = sr * S
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=star_color + (255,))

    # ---- 月亮主体（带睡脸）----
    # 原 svg 是一个"带脸的月牙"形状。这里画一个完整月亮圆作为主体，
    # 脸(闭眼+嘴)叠加其上，形成睡眠意象。
    d.ellipse([pt(96 - 58, 108 - 58), pt(96 + 58, 108 + 58)],
              fill=moon_color + (255,))

    # ---- 睡脸：闭眼两条线 + 嘴 ----
    # 闭眼（左）：上凸弧线表示闭眼
    d.arc([pt(76, 84), pt(104, 112)], start=200, end=340,
          fill=face_color + (255,), width=max(1, int(4 * S)))
    # 闭眼（右）
    d.arc([pt(116, 84), pt(144, 112)], start=200, end=340,
          fill=face_color + (255,), width=max(1, int(4 * S)))
    # 嘴（微笑弧）
    d.arc([pt(86, 116), pt(130, 140)], start=20, end=160,
          fill=face_color + (255,), width=max(1, int(3 * S)))

    return img


def make_foreground(size, inner_ratio=0.66):
    """自适应图标前景：透明背景，图案居中缩小到安全区(66%)"""
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    inner = int(size * inner_ratio)
    icon = draw_moon_icon(inner, with_bg_gradient=False)
    # 居中粘贴
    off = (size - inner) // 2
    img.paste(icon, (off, off), icon)
    return img


def make_notification_icon(size):
    """通知栏小图标：白色月亮剪影(纯 alpha 通道，Android 要求)"""
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    S = size / 192.0
    # 白色月牙(用月亮形状，去掉星空背景，纯白)
    white = (255, 255, 255, 255)
    # 月牙：大圆 + 挖角
    d.ellipse([int(70 * S), int(60 * S), int(130 * S), int(120 * S)], fill=white)
    # 右侧挖一个圆形成月牙
    d.ellipse([int(90 * S), int(52 * S), int(150 * S), int(112 * S)],
              fill=(0, 0, 0, 0))
    # 加一颗小星点缀
    d.ellipse([int(128 * S), int(128 * S), int(140 * S), int(140 * S)], fill=white)
    return img


def save(img, path):
    img.save(path, "PNG")
    print("  生成:", os.path.relpath(path, ROOT))


def main():
    print("=== 生成启动图标 (ic_launcher / ic_launcher_round) ===")
    for density, size in MIPMAP_SIZES.items():
        d = os.path.join(RES, f"mipmap-{density}")
        # 方形图标：圆角 = 20% 尺寸（安卓圆角）
        rounded = int(size * 0.2)
        icon = draw_moon_icon(size, rounded=rounded)
        save(icon, os.path.join(d, "ic_launcher.png"))
        # 圆形图标：完全圆形
        circle = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        base = draw_moon_icon(size, rounded=None)
        mask = Image.new("L", (size, size), 0)
        ImageDraw.Draw(mask).ellipse([0, 0, size - 1, size - 1], fill=255)
        circle.paste(base, (0, 0), mask)
        save(circle, os.path.join(d, "ic_launcher_round.png"))

    print("=== 生成自适应图标前景 (ic_launcher_foreground) ===")
    for density, size in MIPMAP_SIZES.items():
        d = os.path.join(RES, f"mipmap-{density}")
        fg = make_foreground(size)
        save(fg, os.path.join(d, "ic_launcher_foreground.png"))

    print("=== 生成通知栏小图标 (ic_stat_sleep) ===")
    for density, size in {"mdpi": 24, "hdpi": 36, "xhdpi": 48,
                          "xxhdpi": 72, "xxxhdpi": 96}.items():
        d = os.path.join(RES, f"drawable-{density}")
        if not os.path.isdir(d):
            os.makedirs(d, exist_ok=True)
        save(make_notification_icon(size), os.path.join(d, "ic_stat_sleep.png"))

    print("\n全部图标生成完成！")


if __name__ == "__main__":
    main()
