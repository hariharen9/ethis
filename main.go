// ethis opens a clean, single-file editor from the terminal and waits until it is closed.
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
	"time"

	"github.com/hariharen9/ethis/internal/browser"
	"github.com/hariharen9/ethis/internal/cli"
	"github.com/hariharen9/ethis/internal/diff"
	"github.com/hariharen9/ethis/internal/session"
	"github.com/hariharen9/ethis/internal/source"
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
	log := cli.NewLogger(os.Stderr)
	o, err := cli.Parse(os.Args[1:])
	if err != nil {
		log.Error(err)
		return 2
	}
	if o.Help {
		fmt.Print(cli.Help)
		return 0
	}
	if o.About {
		log.About(version)
		return 0
	}
	if o.Version {
		fmt.Println("ethis v" + version)
		return 0
	}
	src, err := open(o)
	if err != nil {
		log.Error(err)
		return 2
	}
	ui, _ := fs.Sub(assets, "ui/dist")
	s, err := session.New(src, ui)
	if err != nil {
		log.Error(err)
		return 2
	}
	s.Configure(o.Read, o.Raw, o.Line, o.Col)

	info := src.Info()
	var openErr error
	if !o.NoOpen {
		openErr = browser.Open(s.URL(), o.Tab)
	}
	started := time.Now()
	log.Opening(info.Name, info.Place, info.Kind, info.Number, s.URL(), o.NoOpen, o.Read, openErr)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	r := s.Run(ctx)
	elapsed := time.Since(started)

	file := info.Name
	if info.Number > 0 {
		file = fmt.Sprintf("%s-%d.md", info.Kind, info.Number)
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
	case o.Read:
		log.Closed(info.Name, elapsed)
	case r.Recovery != "":
		log.Recovery(r.Recovery)
	case r.Lost != "":
		log.Lost(r.Lost)
	case r.Unsaved:
		log.Discarded(info.Name)
	case r.Before != r.After:
		added, removed := diff.Stats(r.Before, r.After)
		log.Saved(info.Name, added, removed, elapsed)
	default:
		log.Unchanged(info.Name, elapsed)
	}
	if r.Unsaved && !o.Read {
		return 1
	}
	return 0
}
