param([int]$TargetPid)

Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Threading;
public class FgHelper {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint f);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  public struct RECT { public int L, T, R, B; }

  public static IntPtr ActivatePid(uint targetPid) {
    IntPtr HWND_TOPMOST = new IntPtr(-1);
    IntPtr HWND_NOTOPMOST = new IntPtr(-2);
    const uint SWP_NOSIZE_NOMOVE = 0x0003;

    for (int i = 0; i < 40; i++) {
      IntPtr found = IntPtr.Zero;
      EnumWindows((h, l) => {
        uint wp = 0;
        GetWindowThreadProcessId(h, out wp);
        if (wp == targetPid && IsWindowVisible(h)) {
          RECT r;
          GetWindowRect(h, out r);
          if ((r.R - r.L) > 220 && (r.B - r.T) > 220) {
            found = h;
            return false;
          }
        }
        return true;
      }, IntPtr.Zero);

      if (found != IntPtr.Zero) {
        ShowWindow(found, 9); // SW_RESTORE
        SetWindowPos(found, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOSIZE_NOMOVE);
        SetWindowPos(found, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOSIZE_NOMOVE);
        SetForegroundWindow(found);
        return found;
      }
      Thread.Sleep(250);
    }
    return IntPtr.Zero;
  }
}
"@

$hwnd = [FgHelper]::ActivatePid([uint32]$TargetPid)
Write-Output ("ACTIVATED=" + $hwnd)
