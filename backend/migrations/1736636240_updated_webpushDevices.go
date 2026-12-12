package migrations

import (
	"encoding/json"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(func(app core.App) error {
		collection, err := app.FindCollectionByNameOrId("pbc_3388177990")
		if err != nil {
			return err
		}

		// update collection data
		if err := json.Unmarshal([]byte(`{
			"createRule": "@request.auth.id != \"\" && (@request.body.channel:isset = false || @request.body.channel:length = 0 || @request.body.channel.owner = @request.auth.id)",
			"updateRule": "@request.auth.id != \"\" && @request.auth.id = owner.id && (@request.body.channel:isset = false || @request.body.channel:length = 0 || @request.body.channel.owner = @request.auth.id)"
		}`), &collection); err != nil {
			return err
		}

		return app.Save(collection)
	}, func(app core.App) error {
		collection, err := app.FindCollectionByNameOrId("pbc_3388177990")
		if err != nil {
			return err
		}

		// update collection data
		if err := json.Unmarshal([]byte(`{
			"createRule": "@request.auth.id != \"\" && @request.auth.id = owner.id && (@request.body.channel:isset = false || @request.body.channel:length = 0 || @request.body.channel.owner = @request.auth.id)",
			"updateRule": null
		}`), &collection); err != nil {
			return err
		}

		return app.Save(collection)
	})
}
