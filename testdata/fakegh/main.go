// A stand-in for the GitHub CLI. It keeps descriptions in files under FAKE_GH_DIR
// and logs its arguments, so tests never touch a real repository.
package main

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

func main() {
	dir := os.Getenv("FAKE_GH_DIR")
	args := os.Args[1:]
	log, _ := os.OpenFile(filepath.Join(dir, "log"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	fmt.Fprintln(log, strings.Join(args, " "))
	if len(args) < 2 {
		os.Exit(2)
	}
	number := "7"
	if len(args) > 2 && !strings.HasPrefix(args[2], "-") {
		number = args[2]
	}
	file := filepath.Join(dir, args[0]+number)
	switch args[1] {
	case "view":
		body, err := os.ReadFile(file)
		if err != nil {
			fmt.Fprintln(os.Stderr, "GraphQL: Could not resolve to a PullRequest with the number of "+number+".")
			os.Exit(1)
		}
		path := map[string]string{"pr": "pull", "issue": "issues"}[args[0]]
		json.NewEncoder(os.Stdout).Encode(map[string]any{
			"number": json.Number(number), "title": "Add <thing>", "body": string(body),
			"url": "https://github.com/me/app/" + path + "/" + number,
		})
	case "edit":
		body, _ := io.ReadAll(os.Stdin)
		os.WriteFile(file, body, 0o644)
	}
}
