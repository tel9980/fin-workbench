#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
生成 exe 图标 packaging/exe/app.ico（纯标准库，不依赖 Pillow）。

设计：深绿圆角底 + 白账页 + 三行分录 + 右下角金色对勾。
4 倍超采样后缩小，边缘才不毛躁。

用法：python3 packaging/exe/make-icon.py [输出路径]
"""
import math
import struct
import sys
import zlib

SS = 4  # 超采样倍数


def rounded_rect(x, y, w, h, r, px, py):
    """点 (px,py) 是否落在圆角矩形内。"""
    if px < x or py < y or px > x + w or py > y + h:
        return False
    cx = min(max(px, x + r), x + w - r)
    cy = min(max(py, y + r), y + h - r)
    dx, dy = px - cx, py - cy
    return dx * dx + dy * dy <= r * r


def inside_page(px, py, size):
    m = size * 0.20
    return rounded_rect(m, m * 0.86, size - 2 * m, size - 1.72 * m, size * 0.05, px, py)


def render(size):
    """返回 RGBA 像素数组（size x size）。"""
    n = size * SS
    buf = bytearray(n * n * 4)

    bg = (16, 74, 45)       # 深绿
    page = (250, 250, 246)  # 账页白
    ink = (110, 125, 118)   # 分录线灰绿
    gold = (214, 158, 46)   # 对勾金

    page_x0, page_x1 = 0.20 * n, 0.80 * n
    page_y0, page_y1 = 0.172 * n, 0.828 * n
    line_h = n * 0.035
    line_gap = n * 0.075
    line_x0, line_x1 = 0.27 * n, 0.73 * n
    line_ys = [0.31 * n, 0.31 * n + line_gap, 0.31 * n + 2 * line_gap]

    # 对勾：两段线段
    def on_check(px, py):
        cx, cy, r = 0.685 * n, 0.735 * n, 0.135 * n
        if (px - cx) ** 2 + (py - cy) ** 2 > r * r:
            return False
        # 白勾：短臂 + 长臂
        def seg(x1, y1, x2, y2, w):
            vx, vy = x2 - x1, y2 - y1
            L2 = vx * vx + vy * vy
            t = 0 if L2 == 0 else max(0, min(1, ((px - x1) * vx + (py - y1) * vy) / L2))
            qx, qy = x1 + t * vx, y1 + t * vy
            return (px - qx) ** 2 + (py - qy) ** 2 <= w * w
        return seg(cx - r * 0.42, cy + r * 0.02, cx - r * 0.08, cy + r * 0.38, r * 0.16) or \
            seg(cx - r * 0.08, cy + r * 0.38, cx + r * 0.46, cy - r * 0.40, r * 0.16)

    for y in range(n):
        for x in range(n):
            px, py = x + 0.5, y + 0.5
            if not rounded_rect(0, 0, n, n, n * 0.22, px, py):
                continue
            r, g, b = bg
            if inside_page(px, py, n):
                r, g, b = page
                for ly in line_ys:
                    if line_x0 <= px <= line_x1 and ly <= py <= ly + line_h:
                        r, g, b = ink
                        break
            if on_check(px, py):
                r, g, b = gold
            i = (y * n + x) * 4
            buf[i:i + 4] = bytes((r, g, b, 255))

    # 超采样缩小
    out = bytearray(size * size * 4)
    for y in range(size):
        for x in range(size):
            rs = gs = bs = as_ = 0
            for dy in range(SS):
                for dx in range(SS):
                    i = ((y * SS + dy) * n + (x * SS + dx)) * 4
                    a = buf[i + 3]
                    rs += buf[i] * a
                    gs += buf[i + 1] * a
                    bs += buf[i + 2] * a
                    as_ += a
            if as_ == 0:
                out[(y * size + x) * 4:(y * size + x) * 4 + 4] = b'\x00\x00\x00\x00'
            else:
                o = (y * size + x) * 4
                out[o] = rs // as_
                out[o + 1] = gs // as_
                out[o + 2] = bs // as_
                out[o + 3] = as_ // (SS * SS)
    return bytes(out)


def png_bytes(size):
    raw = render(size)
    rows = b''.join(b'\x00' + raw[y * size * 4:(y + 1) * size * 4] for y in range(size))

    def chunk(tag, data):
        c = struct.pack('>I', len(data)) + tag + data
        return c + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)

    ihdr = struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0)
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr) +
            chunk(b'IDAT', zlib.compress(rows, 9)) + chunk(b'IEND', b''))


def build_ico(sizes=(16, 32, 48, 64, 128, 256)):
    pngs = [png_bytes(s) for s in sizes]
    head = struct.pack('<HHH', 0, 1, len(sizes))
    offset = 6 + 16 * len(sizes)
    entries = b''
    for s, data in zip(sizes, pngs):
        dim = 0 if s >= 256 else s
        entries += struct.pack('<BBBBHHII', dim, dim, 0, 0, 1, 32, len(data), offset)
        offset += len(data)
    return head + entries + b''.join(pngs)


if __name__ == '__main__':
    path = sys.argv[1] if len(sys.argv) > 1 else 'app.ico'
    data = build_ico()
    with open(path, 'wb') as f:
        f.write(data)
    print('%s  %d bytes' % (path, len(data)))
