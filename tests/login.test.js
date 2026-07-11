import request from "supertest";
import app from "../server/index";

describe("Login API Testing", () => {

  let phone = "9" + Date.now().toString().slice(0, 9);
  let password = "Test@1234";
  let token;

  beforeAll(async () => {
    await request(app)
      .post("/api/auth/register/president")
      .send({
        name: "Test User",
        phone,
        password,
        village: "TestVillage",
        groupId: "G" + Date.now(),
        groupName: "TestGroup"
      });
  });

  it("should login successfully", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ phone, password });

    token = res.body.token;   // ✅ IMPORTANT

    expect(res.statusCode).toBe(200);
  });

  // ✅ ADD HERE
  it("should logout user", async () => {
    const res = await request(app)
      .post("/api/auth/logout")
      .set("Authorization", `Bearer ${token}`);

    expect(res.statusCode).toBe(200);
  });

});