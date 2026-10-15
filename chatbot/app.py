
from flask import Flask, request, jsonify
from tools import LendLocal_chat_tool

app = Flask(__name__)


@app.route("/chat", methods=["POST"])
def chatbot():

    data = request.get_json(silent=True) or {}
    messages = data.get("messages", [])

    if not isinstance(messages, list):
        return jsonify({
            "message": "Invalid messages format."
        }), 400

    valid_messages = []

    for msg in messages:
        if not isinstance(msg, dict):
            continue

        role = msg.get("role")
        content = msg.get("content")

        if role not in ("user", "assistant"):
            continue

        if not isinstance(content, str) or not content.strip():
            continue

        valid_messages.append({
            "role": role,
            "content": content.strip()[:1000]
        })

    valid_messages = valid_messages[-10:]

    if not valid_messages or valid_messages[-1]["role"] != "user":
        return jsonify({
            "message": "Please type a question."
        }), 400

    try:
        answer = LendLocal_chat_tool(valid_messages)

        return jsonify({
            "reply": answer
        })

    except RuntimeError as e:
        return jsonify({
            "message": str(e)
        }), 503

    except Exception:
        app.logger.exception("Chatbot error")

        return jsonify({
            "message": "Sorry, I couldn't answer that right now."
        }), 502


if __name__ == "__main__":
    app.run(
        host="127.0.0.1",
        port=5000,
        debug=False
    )
