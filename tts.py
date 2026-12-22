"""Turns a text file into speech. Runs as its own process: python tts.py in.txt out.wav"""
import sys, pyttsx3
engine = pyttsx3.init()
engine.setProperty("rate", 160)
engine.save_to_file(open(sys.argv[1], encoding="utf-8").read(), sys.argv[2])
engine.runAndWait()
