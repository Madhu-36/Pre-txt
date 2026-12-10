"""Generates the toolbar/store icons: a violet tile with a text cursor and a form-field line."""
from PIL import Image, ImageDraw

SIZE = 512
VIOLET = (91, 63, 196, 255)
WHITE = (255, 255, 255, 255)


def draw():
    img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((0, 0, SIZE - 1, SIZE - 1), radius=112, fill=VIOLET)
    # text cursor (I-beam)
    cx, top, bot, w = 196, 112, 400, 44
    d.rounded_rectangle((cx - w // 2, top, cx + w // 2, bot), radius=10, fill=WHITE)
    d.rounded_rectangle((cx - 64, top - 6, cx + 64, top + 38), radius=14, fill=WHITE)
    d.rounded_rectangle((cx - 64, bot - 38, cx + 64, bot + 6), radius=14, fill=WHITE)
    # the field line it is typing into
    d.rounded_rectangle((282, 346, 424, 392), radius=22, fill=WHITE)
    return img


if __name__ == "__main__":
    big = draw()
    for s in (16, 32, 48, 128):
        big.resize((s, s), Image.LANCZOS).save(f"icons/icon{s}.png")
    print("icons written")
