package server

import "strings"

type responsesAPIResponse struct {
	OutputText string                   `json:"output_text"`
	Output     []responsesAPIOutputItem `json:"output"`
}

type responsesAPIOutputItem struct {
	Content []responsesAPIContentItem `json:"content"`
}

type responsesAPIContentItem struct {
	Type string `json:"type"`
	Text string `json:"text"`
}

func responseOutputText(response responsesAPIResponse) string {
	if text := strings.TrimSpace(response.OutputText); text != "" {
		return text
	}

	for _, output := range response.Output {
		for _, content := range output.Content {
			if content.Type != "output_text" && content.Type != "text" {
				continue
			}
			if text := strings.TrimSpace(content.Text); text != "" {
				return text
			}
		}
	}
	return ""
}
