package httpapi

import (
	"html"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

// The Atom subset OPDS 1.2 and OPDS-PSE 1.2 need. It is written by hand because
// encoding/xml costs three times as much of the binary budget (ruling E-76
// §2.9); opds_test.go reads every shape back with the standard parser.

const (
	opdsNavigation  = "application/atom+xml;profile=opds-catalog;kind=navigation"
	opdsAcquisition = "application/atom+xml;profile=opds-catalog;kind=acquisition"
)

type atomFeed struct {
	id, title string
	updated   time.Time
	links     []atomLink
	entries   []atomEntry
}

type atomEntry struct {
	id, title, content string
	updated            time.Time
	links              []atomLink
}

type atomLink struct {
	rel, typ, href string
	// pages is pse:count; 0 leaves it out.
	pages int64
}

func (f atomFeed) xml() []byte {
	var b strings.Builder
	b.WriteString(`<?xml version="1.0" encoding="UTF-8"?>` + "\n" +
		`<feed xmlns="http://www.w3.org/2005/Atom" xmlns:pse="http://vaemendis.net/opds-pse/ns">` + "\n")
	writeAtomHead(&b, f.id, f.title, f.updated)
	b.WriteString("<author><name>SHELF</name></author>\n")
	writeAtomLinks(&b, f.links)
	for _, e := range f.entries {
		b.WriteString("<entry>\n")
		writeAtomHead(&b, e.id, e.title, e.updated)
		if e.content != "" {
			b.WriteString(`<content type="text">` + xmlText(e.content) + "</content>\n")
		}
		writeAtomLinks(&b, e.links)
		b.WriteString("</entry>\n")
	}
	b.WriteString("</feed>\n")
	return []byte(b.String())
}

func writeAtomHead(b *strings.Builder, id, title string, updated time.Time) {
	b.WriteString("<id>" + xmlText(id) + "</id>\n<title>" + xmlText(title) +
		"</title>\n<updated>" + updated.UTC().Format(time.RFC3339) + "</updated>\n")
}

func writeAtomLinks(b *strings.Builder, links []atomLink) {
	for _, l := range links {
		b.WriteString(`<link rel="` + xmlText(l.rel) + `" type="` + xmlText(l.typ) + `" href="` + xmlText(l.href) + `"`)
		if l.pages > 0 {
			b.WriteString(` pse:count="` + strconv.FormatInt(l.pages, 10) + `"`)
		}
		b.WriteString("/>\n")
	}
}

// xmlText escapes s for element content and double-quoted attributes. What XML
// 1.0 §2.2 cannot carry at all, not even as a reference, becomes U+FFFD; file
// names do contain control characters and undecodable bytes.
func xmlText(s string) string {
	return html.EscapeString(strings.Map(func(r rune) rune {
		if r < ' ' && r != '\t' && r != '\n' && r != '\r' || r == 0xFFFE || r == 0xFFFF {
			return utf8.RuneError
		}
		return r
	}, s))
}
