import request from "supertest";
import app from "../server/index";

let token;
let groupId;

beforeAll(async () => {
  // 1. Register
  const res = await request(app)
    .post("/api/auth/register/president")
    .send({
      name: "Test President",
      email: "president@test.com",
      password: "123456",
      role: "president"
    });

  expect(res.statusCode).toBe(201);
  token = res.body.token;

  // 2. Create group (FIX THIS ROUTE)
  const groupRes = await request(app)
    .post("/api/groups")   // ⚠️ change if needed
    .set("Authorization", `Bearer ${token}`)
    .send({
      name: "SHG Meeting Group"
    });

  expect(groupRes.statusCode).toBe(201);
  groupId = groupRes.body.groupId;
});

describe("Meeting Tests", () => {

  test("Create meeting", async () => {
    const res = await request(app)
      .post(`/api/groups/${groupId}/meetings`)
      .set("Authorization", `Bearer ${token}`)
      .send({
        title: "Weekly Meeting",
        agenda: "Finance discussion",
        date: "2026-04-15"
      });

    expect(res.statusCode).toBe(201);
    expect(res.body).toHaveProperty("meetingId");
  });

  test("Get meetings", async () => {
    const res = await request(app)
      .get(`/api/groups/${groupId}/meetings`)
      .set("Authorization", `Bearer ${token}`);

    expect(res.statusCode).toBe(200);
  });
});