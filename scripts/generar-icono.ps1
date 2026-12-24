# Iconos de OpenClod a partir del logo fuente (build/logo-fuente.png, PNG cuadrado grande).
# Las esquinas se redondean aquí: la fuente puede ser un cuadrado sin recortar.
# Uso: powershell -ExecutionPolicy Bypass -File scripts/generar-icono.ps1 [-Web <carpeta>]
# build/: icon.png (512, instalador y macOS) e icon.ico (7 tamaños, Windows).
# resources/: icon.png (ventana en desarrollo, Linux y «Acerca de») y tray.png / tray@2x.png (bandeja).
# Con -Web, también icon.png (192) y favicon.ico en esa carpeta (la web vive en otro repositorio).
param([string]$Web)
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$src = [System.Drawing.Image]::FromFile("$root\build\logo-fuente.png")

function Render([int]$size) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  # El lado mayor manda; si la fuente no es exactamente cuadrada, se centra.
  $scale = $size / [Math]::Max($src.Width, $src.Height)
  $w = $src.Width * $scale; $h = $src.Height * $scale
  $attrs = New-Object System.Drawing.Imaging.ImageAttributes
  $attrs.SetWrapMode([System.Drawing.Drawing2D.WrapMode]::TileFlipXY)
  $dest = New-Object System.Drawing.Rectangle ([int](($size - $w) / 2)), ([int](($size - $h) / 2)), ([int]$w), ([int]$h)
  $g.DrawImage($src, $dest, 0, 0, $src.Width, $src.Height, [System.Drawing.GraphicsUnit]::Pixel, $attrs)
  $g.Dispose()
  $out = Round $bmp
  $bmp.Dispose()
  $ms = New-Object System.IO.MemoryStream
  $out.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $out.Dispose()
  return ,$ms.ToArray()
}

# Recorta la imagen a un cuadrado de bordes redondeados (radio = $RADIO del lado), con antialias.
$RADIO = 0.225
function Round([System.Drawing.Bitmap]$img) {
  $size = $img.Width
  $out = New-Object System.Drawing.Bitmap $size, $size, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($out)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $d = [Math]::Max(2.0, $size * $RADIO * 2)
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $path.AddArc(0, 0, $d, $d, 180, 90)
  $path.AddArc($size - $d, 0, $d, $d, 270, 90)
  $path.AddArc($size - $d, $size - $d, $d, $d, 0, 90)
  $path.AddArc(0, $size - $d, $d, $d, 90, 90)
  $path.CloseFigure()
  $brush = New-Object System.Drawing.TextureBrush $img
  $g.FillPath($brush, $path)
  $brush.Dispose(); $path.Dispose(); $g.Dispose()
  return $out
}

function Ico([int[]]$sizes) {
  $ms = New-Object System.IO.MemoryStream
  $bw = New-Object System.IO.BinaryWriter $ms
  $blobs = $sizes | ForEach-Object { ,(Render $_) }
  $bw.Write([uint16]0); $bw.Write([uint16]1); $bw.Write([uint16]$sizes.Count)
  $offset = 6 + 16 * $sizes.Count
  for ($i = 0; $i -lt $sizes.Count; $i++) {
    $s = if ($sizes[$i] -ge 256) { 0 } else { $sizes[$i] }
    $bw.Write([byte]$s); $bw.Write([byte]$s); $bw.Write([byte]0); $bw.Write([byte]0)
    $bw.Write([uint16]1); $bw.Write([uint16]32)
    $bw.Write([uint32]$blobs[$i].Length); $bw.Write([uint32]$offset)
    $offset += $blobs[$i].Length
  }
  foreach ($b in $blobs) { $bw.Write($b) }
  $bw.Flush()
  return ,$ms.ToArray()
}

$big = Render 512
[System.IO.File]::WriteAllBytes("$root\build\icon.png", $big)
[System.IO.File]::WriteAllBytes("$root\build\icon.ico", (Ico @(256, 128, 64, 48, 32, 24, 16)))
[System.IO.File]::WriteAllBytes("$root\resources\icon.png", $big)
[System.IO.File]::WriteAllBytes("$root\resources\tray.png", (Render 16))
[System.IO.File]::WriteAllBytes("$root\resources\tray@2x.png", (Render 32))
if ($Web) {
  $destino = (Resolve-Path $Web).Path
  [System.IO.File]::WriteAllBytes("$destino\icon.png", (Render 192))
  [System.IO.File]::WriteAllBytes("$destino\favicon.ico", (Ico @(48, 32, 16)))
}
$src.Dispose()
