package main

import (
	"encoding/json"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// Add problem response type for error handling
type Problem struct {
	Type     string `json:"type"`
	Title    string `json:"title"`
	Status   int    `json:"status"`
	Detail   string `json:"detail"`
	Instance string `json:"instance"`
}

func (app *application) useGotifyEndpoint() {
	app.pb.OnServe().BindFunc(func(se *core.ServeEvent) error {
		se.Router.POST("/message", func(re *core.RequestEvent) error {
			// Helper function to send problem response
			sendProblem := func(status int, title, detail string) error {
				re.Response.Header().Set("Content-Type", "application/problem+json")
				re.Response.WriteHeader(status)
				problem := Problem{
					Type:     "about:blank",
					Title:    title,
					Status:   status,
					Detail:   detail,
					Instance: "/message",
				}
				return json.NewEncoder(re.Response).Encode(problem)
			}

			token := re.Request.Header.Get("X-Gotify-Key")
			if token == "" {
				token = re.Request.URL.Query().Get("token")
			}
			if token == "" {
				auth := strings.Fields(re.Request.Header.Get("Authorization"))
				if len(auth) == 2 && strings.EqualFold(auth[0], "Bearer") {
					token = auth[1]
				}
			}

			// When token is empty, return 401
			if token == "" {
				return sendProblem(401, "Unauthorized", "No valid authentication token provided")
			}

			// Try to find a reciever with the token
			reciever, err := app.pb.FindRecordsByFilter(
				"reciever",                            // collection
				"token = {:token} && type = 'gotify'", // filter
				"-created",                            // sort
				1,                                     // limit
				0,                                     // offset
				dbx.Params{"token": token},            // optional filter params
			)
			if err != nil {
				return sendProblem(500, "Internal Server Error", "Failed to query receiver")
			}

			// When reciever is not found, return 404
			if len(reciever) == 0 {
				return sendProblem(404, "Not Found", "No receiver found for provided token")
			}
			messageCollection, err := app.pb.FindCollectionByNameOrId("message")
			if err != nil {
				return sendProblem(500, "Internal Server Error", "Failed to find message collection")
			}
			// Get channels of reciever and send message to each channel
			// The reciever has the field channels which is a list of channel ids
			channels := reciever[0].GetStringSlice("channels")
			for _, channel := range channels {
				// Send message to channel
				// The message has the fields text and created

				info, err := re.RequestInfo()
				if err != nil {
					return sendProblem(400, "Bad Request", "Message is required")
				}
				messagedata, ok := info.Body["message"].(string)
				if !ok {
					return sendProblem(400, "Bad Request", "Message is required")
				}

				message := core.NewRecord(messageCollection)
				message.Set("text", messagedata)
				message.Set("channel", channel)
				message.Set("deliveryState", "pending")
				err = app.pb.Save(message)
				if err != nil {
					return sendProblem(500, "Internal Server Error", "Failed to save message")
				}
			}

			// Success response
			re.Response.Header().Set("Content-Type", "application/json")
			return json.NewEncoder(re.Response).Encode(map[string]interface{}{
				"success": true,
				"message": "Messages sent successfully",
			})
		}).Unbind(apis.DefaultRejectUnknownTokenMiddlewareId) // This route authenticates with receiver tokens.

		return se.Next()
	})
}
