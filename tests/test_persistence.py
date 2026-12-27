import httpx2


def test_chat_threads_crud_and_isolation(base_url, make_user):
    _, tok_a = make_user()
    _, tok_b = make_user()
    ha = {"Authorization": f"Bearer {tok_a}"}
    hb = {"Authorization": f"Bearer {tok_b}"}

    with httpx2.Client(base_url=base_url, timeout=10) as c:
        # Unauth rejected
        assert c.get("/api/threads").status_code == 401

        # User A creates a thread
        r = c.put(
            "/api/threads/t_alpha_1",
            headers=ha,
            json={
                "title": "Spicy dinner",
                "messages": [{"role": "user", "text": "Spicy dinner under 300"}],
                "restaurant_id": "R001",
            },
        )
        assert r.status_code == 200
        assert r.json()["restaurantId"] == "R001"

        # User A sees it
        rows_a = c.get("/api/threads", headers=ha).json()
        assert len(rows_a) == 1 and rows_a[0]["id"] == "t_alpha_1"

        # User B cannot see, overwrite, or delete User A's thread
        assert c.get("/api/threads", headers=hb).json() == []
        r_hijack = c.put("/api/threads/t_alpha_1", headers=hb, json={"title": "Hacked", "messages": []})
        assert r_hijack.status_code == 404
        c.delete("/api/threads/t_alpha_1", headers=hb)
        assert len(c.get("/api/threads", headers=ha).json()) == 1

        # Invalid thread id rejected
        assert c.put("/api/threads/bad!id", headers=ha, json={"title": "x", "messages": []}).status_code == 400

        # User A deletes own thread
        assert c.delete("/api/threads/t_alpha_1", headers=ha).status_code == 200
        assert c.get("/api/threads", headers=ha).json() == []


def test_saved_baskets_crud_and_isolation(base_url, make_user):
    _, tok_a = make_user()
    _, tok_b = make_user()
    ha = {"Authorization": f"Bearer {tok_a}"}
    hb = {"Authorization": f"Bearer {tok_b}"}

    payload = {
        "restaurant_id": "R010",
        "restaurant_name": "Spice Hub",
        "eta_minutes": 25,
        "total": 240,
        "items": [{"dish_id": "D001", "name": "Dosa", "quantity": 2, "unit_price": 120, "line_total": 240}],
    }

    with httpx2.Client(base_url=base_url, timeout=10) as c:
        assert c.get("/api/baskets").status_code == 401

        r = c.put("/api/baskets/R010", headers=ha, json=payload)
        assert r.status_code == 200
        assert r.json()["total"] == 240

        assert "R010" in c.get("/api/baskets", headers=ha).json()
        assert c.get("/api/baskets", headers=hb).json() == {}

        # User B deleting R010 does not affect User A
        c.delete("/api/baskets/R010", headers=hb)
        assert "R010" in c.get("/api/baskets", headers=ha).json()

        # User A removes R010
        assert c.delete("/api/baskets/R010", headers=ha).status_code == 200
        assert c.get("/api/baskets", headers=ha).json() == {}
