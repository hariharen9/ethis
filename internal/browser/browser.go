// Package browser opens the editor in a window of its own.
package browser

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
)

func chromes() []string {
	var out []string
	switch runtime.GOOS {
	case "windows":
		for _, root := range []string{os.Getenv("ProgramFiles"), os.Getenv("ProgramFiles(x86)"), os.Getenv("LOCALAPPDATA")} {
			if root == "" {
				continue
			}
			for _, p := range []string{`Google\Chrome\Application\chrome.exe`, `Microsoft\Edge\Application\msedge.exe`, `BraveSoftware\Brave-Browser\Application\brave.exe`, `Vivaldi\Application\vivaldi.exe`} {
				out = append(out, filepath.Join(root, p))
			}
		}
	case "darwin":
		home, _ := os.UserHomeDir()
		for _, root := range []string{"/Applications", filepath.Join(home, "Applications")} {
			for _, n := range []string{"Google Chrome", "Microsoft Edge", "Brave Browser", "Chromium", "Vivaldi"} {
				out = append(out, filepath.Join(root, n+".app", "Contents", "MacOS", n))
			}
		}
	default:
		for _, n := range []string{"google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "brave-browser", "vivaldi"} {
			if p, err := exec.LookPath(n); err == nil {
				out = append(out, p)
			}
		}
	}
	return out
}

func start(name string, args ...string) error {
	cmd := exec.Command(name, args...)
	if err := cmd.Start(); err != nil {
		return err
	}
	go cmd.Wait()
	return nil
}

// Open shows url in an app window, or in a tab of the default browser when asked
// or when no browser that supports app windows is installed.
func Open(url string, tab bool) error {
	if !tab {
		for _, p := range chromes() {
			if _, err := os.Stat(p); err == nil && start(p, "--app="+url, "--window-size=1120,900") == nil {
				return nil
			}
		}
	}
	switch runtime.GOOS {
	case "windows":
		return start("rundll32", "url.dll,FileProtocolHandler", url)
	case "darwin":
		return start("open", url)
	default:
		return start("xdg-open", url)
	}
}
