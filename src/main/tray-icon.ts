import { nativeImage, type NativeImage } from 'electron';

/** PNG files of the calendar icon: black for macOS, which recolors it, and blue. */
const MAC =
  'iVBORw0KGgoAAAANSUhEUgAAACQAAAAkCAYAAADhAJiYAAAACXBIWXMAAAsTAAALEwEAmpwYAAABY0lEQVRYw+2WPUsDQRCGD4tYiVgZLAWxPAsb+zQ2lvZqSBkrOzGFPyJtihwH2pi/YKEkZdIJASH/ICkk+PkuTGBYPG7WzOQQ7oWnuZudfch+5KKojG42Cav6oNTAG1EzqA9OB3wTHYN6USpgl+ixCXrseRZZ9ZW/iFTBPZizplrMqXdVKrMORgYiPkOaKzfnK5BZcCYRarMBT2BPcQ+5Xs/seVsilLABicEpy+ofLKR1Dy0l1AcNxhXREPJbfX8ZIWv+v9AMjJWZaW1qrSRFCB3TTfwANooWOvH+Ay+KFPJlPsGRtdA1eAG3YC1Hpm69h7bBF3uf0veNVEZdyH0uTLy7ZBAgY7Jk++A146LLkzHb1Dt0rENlTE/ZFnikug+hjPmxdxv6FBxa3tRd7xRpJ2X9u5IBLTZgCu6UmbL+NxKhA/C+gk8PN0cs/VkvjaVc72boWse0fKnicqW0THFUpoxRfgCn37wRa8RTUgAAAABJRU5ErkJggg==';
const OTHER =
  'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAACXBIWXMAAAsTAAALEwEAmpwYAAAB+UlEQVRYw+1WvU7DMBCuQIIFEBOMhZIUqQOIBQYGngA2pg4QmwEqWLvShZ/HACYkxCugMiIQRWVjgY3WrkACOiE13LlxG4kmcRJHCKmWTkrsu/s++86+S6X6Q2GkN97HTdrYzdLaXJAu6qAu2mgjYBB+blJuG5R95Ar1ES89XEMdoQs2+ghQdotOhVi1jJcerkk9tIkMaFqNJZOyM4OwG5PwO5BmhwBlj87cb8E1qYc2MIc+gMwphGVRCXyG8DUw+u4C6hH0aVC+qnLcL7rBu2Hhz77g07Q26VbObDIT4wrf1c68xVZErHuIWOvaV3EOfaAvOZ/Zfp1IhU0i+C878W8hSf8NsJbjoxw2iT0JZGl9GXZxDVIMDiEvoi7axCIgs1iTNMMTSEr+DQGZxTrEfYsiJaHS2LcHAOgAbsEVPDoLUZ7y6AQQnLAT16t3mQiBWcJHUfzAnUpY0E7AtOrzWGrb4rzpPcBBSlGrqS8BAN1xF5YsZVsq4NoItLsifu9zxUpx+4nAHDDyjTHM8jDg2m+Bsfc0DE/rhSp4MtdQJB/PKzUYYQhMkbe06ypVNDa1FekXMbw11+1B2NWXrP3CMGYlBH8PskcAf5+I4d+QEnaUWEtG2GHgceXW7SFgfIxs9QGDL9gY+lYPHByVyImYlVDEPOjY++Mvxw9Tyx5/ncW/NgAAAABJRU5ErkJggg==';

export function trayIcon(platform: NodeJS.Platform): NativeImage {
  const mac = platform === 'darwin';
  const icon = nativeImage.createFromBuffer(Buffer.from(mac ? MAC : OTHER, 'base64'), {
    scaleFactor: 2,
  });
  icon.setTemplateImage(mac);
  return icon;
}
