// mdthis opens a rich Markdown editor from the terminal and waits until it is closed.
package main

import (
	"context"
	"embed"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/signal"
	"syscall"

	"github.com/hariharen9/mdthis/internal/browser"
	"github.com/hariharen9/mdthis/internal/cli"
	"github.com/hariharen9/mdthis/internal/diff"
	"github.com/hariharen9/mdthis/internal/session"
	"github.com/hariharen9/mdthis/internal/source"
)

//go:embed all:ui/dist
var assets embed.FS

var version = "0.1.0"

func main() { os.Exit(run()) }

func open(o cli.Options) (source.Source, error) {
	switch o.Kind {
	case "stdin":
		text, err := io.ReadAll(os.Stdin)
		return &source.Pipe{Text: text}, err
	case "pr", "issue":
		return source.OpenGitHub(o.Kind, o.Target, o.Repo)
	default:
		return source.OpenFile(o.Target)
	}
}

func run() int {
	say := func(format string, args ...any) { fmt.Fprintf(os.Stderr, format+"\n", args...) }
	o, err := cli.Parse(os.Args[1:])
	if err != nil {
		say("mdthis: %v", err)
		return 2
	}
	if o.Help {
		fmt.Print(cli.Help)
		return 0
	}
	if o.Version {
		fmt.Println("mdthis", version)
		return 0
	}
	src, err := open(o)
	if err != nil {
		say("mdthis: %v", err)
		return 2
	}
	ui, _ := fs.Sub(assets, "ui/dist")
	s, err := session.New(src, ui)
	if err != nil {
		say("mdthis: %v", err)
		return 2
	}

	name := src.Info().Name
	if o.NoOpen {
		say("Open this to edit %s:\n%s", name, s.URL())
	} else if err := browser.Open(s.URL(), o.Tab); err != nil {
		say("mdthis could not open a browser. Open this yourself:\n%s", s.URL())
	} else {
		say("Editing %s. Close the editor to come back here.", name)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	r := s.Run(ctx)

	file := name
	if n := src.Info().Number; n > 0 {
		file = fmt.Sprintf("%s-%d.md", src.Info().Kind, n)
	} else if o.Kind == "stdin" {
		file = "stdin.md"
	}
	switch {
	case o.Diff:
		fmt.Print(diff.Unified(file, r.Before, r.After))
	case o.Kind == "stdin":
		// Even when edits are thrown away: the next program must not receive an empty document.
		fmt.Print(r.After)
	}
	switch {
	case r.Recovery != "":
		say("Closed without saving. Your edits are kept in %s", r.Recovery)
	case r.Lost != "":
		say("Closed without saving, and your edits could not be written to disk. Here they are:\n\n%s", r.Lost)
	case r.Unsaved:
		say("Discarded your unsaved edits.")
	case r.Before != r.After:
		say("Saved %s.", name)
	default:
		say("No changes.")
	}
	if r.Unsaved {
		return 1
	}
	return 0
}
