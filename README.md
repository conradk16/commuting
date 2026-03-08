Setup:

python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt

Then run the app with:

uvicorn app.main:app --reload